import type { Effects, Element, GroupElement, TextBody } from '../../model/element';
import { paintOverhang, readEffects, readReflection, TEXT_OVERHANG } from '../../model/effects';
import type { AnimState } from '../../anim/state';
import type { Master, PlaceholderStyle } from '../../model/master';
import { placeholderHintFor } from '../../model/placeholder-hints';
import type { SlidesDocument } from '../../model/presentation';
import { deckFontAliases } from '../../model/deck-fonts';
import { deckFontScale, slideMaster } from '../../model/presentation';
import { picturesOf } from '../../model/picture';
import type { Theme } from '../../model/theme';
import {
  IDENTITY_GROUP_TRANSFORM,
  composeGroupMatrix,
  groupToTransform,
  type GroupTransform,
} from '../../model/group';
import { boundingBox } from '../../model/frame';
import { readThreeD, type ThreeD } from '../../model/three-d';
import { withAnimState } from './anim-paint';
import { withLook } from './anim-look';
import { relativeTo } from '../../anim/state';
import { drawChart } from './chart-renderer';
import { drawConnector } from './connector-renderer';
import { drawConnectorLabel } from './connector-label';
import { drawShape, isSingleDraw, paintShapeText } from './shape-renderer';
import { createLayer, drawLayer, isLayerContext } from './paint-layer';
import { paintWithEffects } from './silhouette-effects';
import { planeBody, solidBody, type SolidSource, type StandingText } from './solid-renderer';
import { growth, pictureOutline, sideColor, solidOutline } from './shapes/outline';
import { drawTable } from './table-renderer';
import { drawText, paintTextBoxDecorations } from './text-renderer';
import { getOrLoadImage } from './image-cache';
import { noteConnectorLink, noteElementLink, recordsLinks } from './link-recorder';
import { drawImageElement, type LivePicture } from './image-renderer';
import { applyShadow, clearShadow, paintReflection, paintShadowOnly } from './effects-renderer';

const EMPTY_LOOKUP: ReadonlyMap<string, Element> = new Map();

/**
 * Per-surface paint switches, threaded unchanged through group recursion.
 * `showPlaceholderHints` paints the "Click to add title" ghost inside an
 * empty layout placeholder. It is an editing affordance, so it is off
 * unless the surface asks: only the editable editor canvas and the layout
 * picker opt in — never presentation, thumbnails, or export.
 */
export interface ElementPaintOptions {
  showPlaceholderHints?: boolean;
  /** The master whose placeholder styles the hints take; the deck's if absent. */
  master?: Master;
  /** What shows in place of an image element's bitmap; see `SlideRendererOptions`. */
  livePicture?: (elementId: string) => LivePicture | undefined;
  /** Inside a turned group: where to put text that is not to turn with it. */
  standing?: { from: GroupTransform; texts: StandingText[] };
}
const NO_PAINT_OPTIONS: ElementPaintOptions = {};

/**
 * Accumulated flip from ancestor groups + this element. Threaded
 * through `drawElement` recursion so a text leaf inside a flipped
 * group can counter-flip against the total accumulated flip, not just
 * its own.
 */
type FlipState = { h: boolean; v: boolean };
const NO_FLIP: FlipState = { h: false, v: false };

/**
 * Paint a child callback inside a centred counter-flip transform so
 * its content is NOT mirrored even when the surrounding context has
 * accumulated `flipH` / `flipV`. Used for text (inline shape text +
 * standalone text elements): PowerPoint / Google Slides keep text
 * glyphs readable when a shape is flipped — only the geometry mirrors.
 *
 * Centred flip is its own inverse, so applying the same operation
 * around the same centre cancels the accumulated flip without
 * disturbing the surrounding rotation or scale.
 */
function withCounterFlip(
  ctx: CanvasRenderingContext2D,
  size: { w: number; h: number },
  flip: FlipState,
  paint: () => void,
): void {
  if (!flip.h && !flip.v) {
    paint();
    return;
  }
  ctx.save();
  try {
    ctx.translate(size.w / 2, size.h / 2);
    ctx.scale(flip.h ? -1 : 1, flip.v ? -1 : 1);
    ctx.translate(-size.w / 2, -size.h / 2);
    paint();
  } finally {
    ctx.restore();
  }
}

/**
 * Draw an element in world coordinates. Sets up the frame transform
 * (translate + rotate around frame centre), dispatches to the
 * type-specific painter, and restores the ctx state. Per-type painters
 * always work in element-local coordinates.
 *
 * `doc` and `theme` are threaded in so shape/text painters can resolve
 * `ThemeColor`/`ThemeFont` against the deck's active theme. The image
 * painter intentionally ignores the theme — its placeholder colors are
 * a system-fallback UI, not themed content.
 *
 * `onAssetLoad` is invoked the first time an async resource (currently
 * only images) finishes loading. The slide-renderer wires this to a
 * re-render request so the slide repaints once the asset arrives.
 *
 * `anim` is the optional animation transform (opacity / translate / scale
 * / rotation in slide-space) applied around the element centre before the
 * static paint. When absent or identity the render path is byte-identical
 * to the un-animated path. `anim.hidden` skips the paint entirely. The
 * static body lives in `drawElementBody`; this wrapper only layers the
 * animation transform so #387's effect rendering stays untouched.
 *
 * `paintOpts` carries the per-surface switches ({@link ElementPaintOptions}).
 */
export function drawElement(
  ctx: CanvasRenderingContext2D,
  element: Element,
  doc: SlidesDocument,
  theme: Theme,
  onAssetLoad: () => void,
  elementsLookup: ReadonlyMap<string, Element> = EMPTY_LOOKUP,
  parentFlip: FlipState = NO_FLIP,
  parentTransform: GroupTransform = IDENTITY_GROUP_TRANSFORM,
  anim?: AnimState,
  paintOpts: ElementPaintOptions = NO_PAINT_OPTIONS,
): void {
  if (anim?.hidden) return;
  // `Element.frame` and `Element.data` are both required by the model, but
  // decks holding an element without one exist and every path below
  // dereferences them unconditionally — `element.frame.x` for the animation
  // centre and `!!frame.flipH` in `drawElementBody` for the frame,
  // `element.data.effects?.shadow` for the data, which runs for shape /
  // image / text / table / chart alike. There is no error boundary above the
  // canvas, so the throw blanks the entire app rather than losing one
  // element — skip it.
  //
  // Connectors are exempt from both: they return before either deref,
  // painting from their endpoints, and carry no `data` sub-object at all.
  if (element.type !== 'connector' && (!element.frame || !element.data)) {
    return;
  }
  // `!element.frame` can only still be true for a connector, which the
  // guard above lets through — but the animation transform needs a frame
  // centre regardless of type. Paint it un-animated rather than throw; a
  // connector is drawn from its endpoints either way.
  const { x, y } = element.frame ?? { x: 0, y: 0 };
  const paragraphs = anim?.paragraphs && new Map([...anim.paragraphs].map(([i, s]) => [i, relativeTo(s, x, y)]));
  const shown = anim?.look ? withLook(element, anim.look, theme) : element;
  withAnimState(ctx, anim, element.frame && boundingBox(element.frame), () => {
    drawElementBody(
      ctx, shown, doc, theme, onAssetLoad,
      elementsLookup, parentFlip, parentTransform, paintOpts, paragraphs,
    );
  });
}

function drawElementBody(
  ctx: CanvasRenderingContext2D,
  element: Element,
  doc: SlidesDocument,
  theme: Theme,
  onAssetLoad: () => void,
  elementsLookup: ReadonlyMap<string, Element> = EMPTY_LOOKUP,
  parentFlip: FlipState = NO_FLIP,
  parentTransform: GroupTransform = IDENTITY_GROUP_TRANSFORM,
  paintOpts: ElementPaintOptions = NO_PAINT_OPTIONS,
  paragraphs?: ReadonlyMap<number, AnimState>,
): void {
  // Connectors paint directly in world coordinates and need a lookup map
  // to resolve attached endpoints — skip the per-element frame transform.
  if (element.type === 'connector') {
    // Inside a group the ctx already has the group's transform applied
    // and the connector's own `start.x/y` / `end.x/y` for free endpoints
    // are stored in group-local space (store.group() normalises them).
    // `buildElementWorldLookup` re-lifts those free endpoints into world
    // space, and attached endpoints always resolve through the lookup
    // against world frames — so the lookup's connector is the single
    // source of truth for "world-coordinate endpoints".
    //
    // We undo the parent-group transform so the ctx is back at
    // slide-world, then hand drawConnector the lookup's view of the
    // connector. Both endpoint kinds now agree on world coords; the
    // bug where attached endpoints drifted by the group's translation
    // (and free endpoints stayed correct only by coincidence) is gone.
    if (parentTransform !== IDENTITY_GROUP_TRANSFORM) {
      const inv = invertGroupTransform(parentTransform);
      // Singular parent transform — group has zero width or height. Skip
      // the connector rather than crashing the slide; the broken group
      // is visible on its own.
      if (inv === null) return;
      const worldEl = (elementsLookup.get(element.id) ?? element) as typeof element;
      ctx.save();
      ctx.transform(inv.a, inv.b, inv.c, inv.d, inv.tx, inv.ty);
      drawConnector(ctx, worldEl, elementsLookup, theme, PX_PER_INCH * deckFontScale(doc.meta));
      noteConnectorLink(ctx, worldEl);
      drawConnectorLabel(ctx, worldEl, elementsLookup, theme, deckFontScale(doc.meta), deckFontAliases(doc.meta.fonts));
      ctx.restore();
    } else {
      drawConnector(ctx, element, elementsLookup, theme, PX_PER_INCH * deckFontScale(doc.meta));
      noteConnectorLink(ctx, element);
      drawConnectorLabel(ctx, element, elementsLookup, theme, deckFontScale(doc.meta), deckFontAliases(doc.meta.fonts));
    }
    return;
  }

  const { frame } = element;
  // Accumulated flip = ancestor flip XOR own flip. Threaded to children
  // (groups) so a nested text leaf un-flips against the total flip, and
  // used here to wrap text painting in a counter-flip even at the top
  // level (no parent, parentFlip = NO_FLIP).
  const ownFlipH = !!frame.flipH;
  const ownFlipV = !!frame.flipV;
  const totalFlip: FlipState = {
    h: parentFlip.h !== ownFlipH,
    v: parentFlip.v !== ownFlipV,
  };
  ctx.save();
  // try/finally so the ctx state is always restored, even if a
  // per-type painter throws. Without this, a single corrupted element
  // (e.g. malformed image data) leaks the rotate / translate transform
  // into every subsequent element on the slide.
  try {
    const flipped = ownFlipH || ownFlipV;

    // For groups, children are stored in the group's local reference space
    // (0..refSize.w × 0..refSize.h). We must scale that space to match the
    // on-screen bbox (0..frame.w × 0..frame.h) so children scale
    // proportionally when the group is resized. For non-group elements, the
    // local space IS the frame, so refW/refH equal frame.w/h (scale = 1).
    const isGroup = element.type === 'group';
    const refW = isGroup ? (element.data.refSize?.w ?? frame.w) : frame.w;
    const refH = isGroup ? (element.data.refSize?.h ?? frame.h) : frame.h;
    const scaleX = refW > 0 ? frame.w / refW : 1;
    const scaleY = refH > 0 ? frame.h / refH : 1;
    const needsTransform =
      frame.rotation !== 0 || flipped || scaleX !== 1 || scaleY !== 1;

    if (!needsTransform) {
      ctx.translate(frame.x, frame.y);
    } else {
      // Centre-relative transform: rotate, then flip, then scale the local
      // space, then move the local origin back to the frame top-left.
      // Flip uses the same centre as rotation, matching OOXML
      // <a:xfrm flipH/flipV> semantics. The frame rect itself is unchanged,
      // so hit-test and selection-box math stay valid.
      ctx.translate(frame.x + frame.w / 2, frame.y + frame.h / 2);
      if (frame.rotation !== 0) ctx.rotate(frame.rotation);
      if (flipped) {
        ctx.scale(frame.flipH ? -1 : 1, frame.flipV ? -1 : 1);
      }
      if (scaleX !== 1 || scaleY !== 1) ctx.scale(scaleX, scaleY);
      // Use refW/refH here so the local origin lands at the top-left of the
      // local (reference) space, not of the scaled frame.
      ctx.translate(-refW / 2, -refH / 2);
    }
    // Per-type painters work in local space; for groups that is the refSize
    // space. For non-groups refW/refH == frame.w/h, so size is unchanged.
    const size = { w: refW, h: refH };
    if (element.type === 'group') {
      // Recurse into the group's children. Each child's frame is in
      // group-local coordinates (0..w × 0..h), so painting them under
      // the group's own frame transform places them correctly in world
      // space. Arbitrary nesting depth is handled by recursion.
      //
      // Connector children take the early return at the top of
      // drawElement and use `childTransform` to undo this ctx layer
      // before painting in world coords — see the connector branch above.
      const childTransform = composeGroupMatrix(
        parentTransform,
        groupToTransform(element),
      );
      const paintChildren = (target: CanvasRenderingContext2D, texts?: StandingText[]) => {
        const options = texts ? { ...paintOpts, standing: { from: childTransform, texts } } : paintOpts;
        for (const child of element.data.children) {
          drawElement(
            target, child, doc, theme, onAssetLoad,
            elementsLookup, totalFlip, childTransform, undefined, options,
          );
        }
      };
      noteElementLink(ctx, element, size, () => {
        const pxPerInch = PX_PER_INCH * deckFontScale(doc.meta);
        paintGroup(ctx, size, element.data.effects, theme, totalFlip, pxPerInch, paintChildren);
      });
    } else {
      // Resolved per-deck so PPTX decks authored at a non-default
      // physical size render text at the proportion their source
      // expects. Decks without `meta.pxPerPt` (everything in-app
      // authored before this change) keep `1` here — no regression.
      const fontScale = deckFontScale(doc.meta);
      const fonts = deckFontAliases(doc.meta.fonts);
      // Imported effects go through `paintWithEffects`, on shapes, pictures
      // and text. What it leaves alone, a shadow made in the app, is the
      // canvas's own. That one is for single-silhouette leaves only
      // (shape / image / text): a table would cast one per cell, so it is
      // excluded here and in the panel's section routing.
      const { effects } = element.data;
      const shadow = effects?.shadow;
      // Reflection is a separate faded mirror painted below the element
      // (single-silhouette leaves only — shape / image / text).
      const reflection = readReflection(element.data.effects?.reflection);
      // Repaint once the picture of a fill arrives; the painters, which only
      // know the context, show its base color until then.
      for (const picture of picturesOf([element])) {
        // An image element sees to its own.
        if (picture !== element.data) getOrLoadImage(picture.src, onAssetLoad);
      }
      noteElementLink(ctx, element, size);
      const scene = {
        mirror: totalFlip,
        pxPerInch: PX_PER_INCH * fontScale,
        // Not while a paragraph moves, a picture is still on its way, or text is noted.
        paintKey: () => (paragraphs?.size || paintOpts.standing || !picturesOf([element]).every(({ src }) => getOrLoadImage(src, onAssetLoad))
          ? undefined
          : JSON.stringify([element.data, fontScale, fonts && [...fonts], totalFlip, frame.rotation])),
      };
      // Text with bevels and depth of its own (`TextBody.threeD`).
      const solidText = (text: TextBody | undefined, paint: (t: CanvasRenderingContext2D) => void) => {
        const threeD = text?.threeD && readThreeD(text.threeD);
        if (!threeD) return paint;
        const { standing } = paintOpts;
        if (threeD.flat && standing) {
          const out = invertGroupTransform(standing.from);
          const place = out && composeGroupMatrix({ ...IDENTITY_GROUP_TRANSFORM, ...out },
            composeGroupMatrix(parentTransform, groupToTransform({ frame, data: {} } as GroupElement)));
          let noted = !place;
          return () => {
            if (!noted) standing.texts.push({ place: place!, size, z: threeD.flat!.z, paint });
            noted = true;
          };
        }
        return (t: CanvasRenderingContext2D) => {
          const key = paragraphs?.size ? undefined : JSON.stringify([text, fontScale, totalFlip, frame.rotation]);
          const color = text!.blocks[0]?.inlines[0]?.style.color as SolidSource['color'];
          const source: SolidSource = { ...scene, outline: 'painted', key, overhang: TEXT_OVERHANG, color, body: paint };
          (solidBody(t, size, threeD, source, theme)?.body ?? paint)(t);
        };
      };
      switch (element.type) {
        case 'shape': {
          const textFlip = { flipH: totalFlip.h, flipV: totalFlip.v };
          // Geometry paints under the accumulated flip transform — fills,
          // strokes, and path outlines are supposed to mirror. Text inside
          // the shape is then painted under a centred counter-flip so
          // glyphs stay readable (PowerPoint / Google Slides behavior).
          const { data } = element;
          const paintGeometry = (t: CanvasRenderingContext2D) => drawShape(t, size, data, theme);
          const paintText = solidText(data.text, (t) =>
            withCounterFlip(t, size, totalFlip, () => {
              paintShapeText(t, size, data, theme, fontScale, fonts, textFlip, frame.rotation, paragraphs);
            }));
          // The effects of a shape that shows nothing else are its text's.
          const hollow = !data.fill && !data.stroke && !!data.text;
          const overhang = hollow ? TEXT_OVERHANG : paintOverhang(size, data);
          const solid = solidOf(ctx, size, effects, theme, {
            ...scene, overhang,
            outline: solidOutline(data, size),
            key: JSON.stringify([data.kind, data.adjustments, data.path, !!data.fill, data.stroke?.width, data.stroke?.align]),
            color: sideColor(data),
            body: hollow ? paintText : paintGeometry,
            text: hollow ? undefined : paintText,
          });
          const options = {
            overhang: solid?.overhang ?? overhang,
            mirror: totalFlip,
            single: !solid && !hollow && isSingleDraw(data),
          };
          const paintBody = solid?.body ?? (hollow ? paintText : paintGeometry);
          const painted = paintWithEffects(ctx, size, effects, theme, paintBody, options);
          if (!painted) {
            if (shadow) applyShadow(ctx, shadow, theme);
            (solid?.body ?? paintGeometry)(ctx);
            // Clear before the text pass so glyphs aren't double-shadowed
            // on top of the already-shadowed fill.
            if (shadow) clearShadow(ctx);
          }
          if (!solid && (!painted || !hollow)) paintText(ctx);
          if (reflection) {
            paintReflection(ctx, size, reflection, (t) => {
              if (solid) {
                if (!paintWithEffects(t, size, innerEffects(effects), theme, solid.body, options)) solid.body(t);
                return;
              }
              // Match the main pass: geometry mirrors with the element's
              // flip (applied when the mirror is blitted), text stays
              // readable via counter-flip. No-op when the element isn't
              // flipped.
              if (!paintWithEffects(t, size, innerEffects(effects), theme, paintGeometry, options)) paintGeometry(t);
              paintText(t);
            }, totalFlip);
          }
          break;
        }
        case 'text': {
          // Only ref-bearing elements get a ghost hint — user-added text
          // boxes (no `placeholderRef`) must remain blank when empty —
          // and only on a surface that opted in (the editing canvas).
          // Slot typography (font role + size, color role, alignment)
          // comes from the slide's master so the hint matches what the
          // user will see when they start typing.
          let placeholderHint:
            | { text: string; style: PlaceholderStyle }
            | undefined;
          if (paintOpts.showPlaceholderHints && element.placeholderRef) {
            const master = paintOpts.master ?? slideMaster({}, doc) ?? doc.masters[0];
            const style =
              master?.placeholderStyles[element.placeholderRef.type]
              ?? master?.placeholderStyles.body;
            if (style) {
              placeholderHint = {
                text: placeholderHintFor(element.placeholderRef.type),
                style,
              };
            }
          }
          // Text glyphs are never mirrored; counter-flip the accumulated
          // flip so the box position still mirrors (via the surrounding
          // transform) but the text inside reads left-to-right.
          const { data } = element;
          const paintText = (target: CanvasRenderingContext2D, all = data): void => {
            let what = all;
            // Only the glyphs are solid, not the box behind them.
            if (what.threeD && (what.fill || what.stroke)) {
              paintTextBoxDecorations(target, size, what, theme);
              what = { ...what, fill: undefined, stroke: undefined };
            }
            solidText(what, (t) => withCounterFlip(t, size, totalFlip, () => {
              const rotation = frame.rotation;
              drawText(t, size, what, theme, { placeholderHint, fontScale, fonts, rotation, paragraphs });
            }))(target);
          };
          // A box casts the effects itself, and its text stands on it.
          const boxed = !!data.fill || !!data.stroke;
          const paintBox = (t: CanvasRenderingContext2D) => paintTextBoxDecorations(t, size, data, theme);
          const overhang = boxed ? paintOverhang(size, data) : TEXT_OVERHANG;
          const solid = placeholderHint ? undefined : solidOf(ctx, size, effects, theme, {
            ...scene, overhang,
            outline: solidOutline({ ...data, kind: 'rect' }, size),
            key: JSON.stringify(['rect', !!data.fill, data.stroke?.width, data.stroke?.align]),
            color: sideColor(data),
            body: boxed ? paintBox : (t) => paintText(t),
            text: boxed ? (t) => paintText(t, { ...data, fill: undefined, stroke: undefined }) : undefined,
          });
          const options = { mirror: totalFlip, overhang: solid?.overhang ?? overhang };
          const paintAll = (t: CanvasRenderingContext2D, applied: typeof effects): boolean => {
            if (solid) return paintWithEffects(t, size, applied, theme, solid.body, options);
            if (!boxed) return paintWithEffects(t, size, applied, theme, (to) => paintText(to), options);
            if (!paintWithEffects(t, size, applied, theme, paintBox, options)) return false;
            paintText(t, { ...data, fill: undefined, stroke: undefined });
            return true;
          };
          const hint = placeholderHint !== undefined && !boxed;
          if (hint || !paintAll(ctx, effects)) {
            if (shadow) applyShadow(ctx, shadow, theme);
            if (solid) solid.body(ctx);
            else paintText(ctx);
          }
          if (reflection) {
            // Mirror the main pass's counter-flip so reflected text keeps
            // the same orientation as the element under flipH / flipV.
            paintReflection(ctx, size, reflection, (t) => {
              if (!paintAll(t, innerEffects(effects))) (solid?.body ?? paintText)(t);
            }, totalFlip);
          }
          break;
        }
        case 'image': {
          // Images intentionally mirror with flipH/flipV — the user is
          // flipping a picture, so no counter-flip is applied.
          const { data } = element;
          const live = paintOpts.livePicture?.(element.id);
          if (live === 'hidden') break;
          const paintFlat = (t: CanvasRenderingContext2D) => {
            drawImageElement(t, size, data, theme, onAssetLoad, live);
          };
          const overhang = paintOverhang(size, data);
          // A solid keeps what it baked, which would freeze a playing video.
          const solid = live ? undefined : solidOf(ctx, size, effects, theme, {
            ...scene, overhang,
            outline: pictureOutline(data, size),
            key: JSON.stringify([data.clip, data.stroke?.width, data.stroke?.align]),
            color: data.stroke?.color,
            body: paintFlat,
          });
          const paintImage = solid?.body ?? paintFlat;
          const options = {
            overhang: solid?.overhang ?? overhang,
            mirror: totalFlip,
            single: !solid && !data.clip && !data.stroke && !data.fill,
          };
          if (!paintWithEffects(ctx, size, effects, theme, paintImage, options)) {
            if (shadow) applyShadow(ctx, shadow, theme);
            if (shadow && !solid && (data.clip || data.stroke || data.fill)) {
              // One silhouette: no part may shade another.
              if (paintShadowOnly(ctx, size, paintImage, growth(data.stroke))) clearShadow(ctx);
            }
            paintImage(ctx);
          }
          if (reflection) {
            paintReflection(ctx, size, reflection, (t) => {
              if (!paintWithEffects(t, size, innerEffects(effects), theme, paintImage, options)) paintImage(t);
            }, totalFlip);
          }
          break;
        }
        case 'table':
          // P1 paints the whole table (fills, borders, AND cell text)
          // under counter-flip, so `frame.flipH` / `frame.flipV` on a
          // TableElement is a visual no-op for now. Diverges from the
          // 'shape' case (geometry mirrors, text counter-flips), but
          // tables are rarely flipped in practice and the OOXML
          // `<p:graphicFrame>` schema doesn't surface flipH/flipV the
          // same way it does on `<p:sp>` shapes. Tracked as a follow-up
          // in `docs/design/slides/slides-tables.md` (Known limitations).
          withCounterFlip(ctx, size, totalFlip, () => {
            drawTable(ctx, size, element.data, theme, { fontScale, fonts });
          });
          break;
        case 'chart':
          // Same painting shape as 'table': no in-app editing yet, so
          // there is no text-vs-geometry split to counter-flip
          // separately — the whole chart paints as one unit.
          if (shadow) applyShadow(ctx, shadow, theme);
          withCounterFlip(ctx, size, totalFlip, () => {
            drawChart(ctx, size, element.data, theme, { fontScale, fonts });
          });
          break;
      }
    }
  } finally {
    ctx.restore();
  }
  // `doc` is threaded for forward compatibility — Task 4 wires the
  // text renderer to a colorResolver that closes over the deck's
  // resolved palette.
  void doc;
}

/** At which a deck of the default size is shown. */
const PX_PER_INCH = 96;

/** The element as a solid, where its 3-D settings show; a hollow one is only turned. */
function solidOf(
  ctx: CanvasRenderingContext2D,
  size: { w: number; h: number },
  effects: Effects | undefined,
  theme: Theme,
  source: SolidSource,
) {
  const threeD: ThreeD | undefined = effects?.threeD && readThreeD(effects.threeD);
  if (!threeD) return undefined;
  return solidBody(ctx, size, threeD, source, theme) ?? (source.outline ? undefined : planeBody(ctx, size, threeD, source));
}

/** The effects a reflection shows too; the others lie outside what it mirrors. */
function innerEffects(effects: Effects | undefined): Effects {
  return { softEdge: effects?.softEdge, innerShadow: effects?.innerShadow };
}

/**
 * Paint a group with the effects of the whole: its members cast one shadow.
 * They are painted into a layer for that, once, however deep groups nest.
 */
function paintGroup(
  ctx: CanvasRenderingContext2D,
  size: { w: number; h: number },
  effects: Effects | undefined,
  theme: Theme,
  mirror: FlipState,
  pxPerInch: number,
  paintMembers: (target: CanvasRenderingContext2D, standing?: StandingText[]) => void,
): void {
  const threeD = effects?.threeD && readThreeD(effects.threeD);
  const turned = threeD && planeBody(ctx, size, threeD, { body: paintMembers, overhang: TEXT_OVERHANG, mirror, pxPerInch });
  const paintChildren = turned?.body ?? paintMembers;
  const overhang = turned?.overhang ?? TEXT_OVERHANG;
  const reflection = readReflection(effects?.reflection);
  const wanted = !recordsLinks(ctx) && (readEffects(effects) || reflection);
  const layer = wanted ? createLayer(ctx, size, overhang) : undefined;
  if (!layer) {
    paintChildren(ctx);
    return;
  }
  paintChildren(layer.ctx);
  const paint = (target: CanvasRenderingContext2D): void => {
    // Straight onto the slide, where members larger than the layer show whole.
    if (target === ctx && !isLayerContext(ctx)) paintChildren(ctx);
    else drawLayer(target, layer);
  };
  if (!paintWithEffects(ctx, size, effects, theme, paint, { overhang, mirror })) paint(ctx);
  if (reflection) paintReflection(ctx, size, reflection, (t) => drawLayer(t, layer), mirror);
}

/**
 * Affine inverse of a GroupTransform in the 6-coefficient form
 * `ctx.transform` consumes. Used to undo the cumulative parent-group
 * transform before drawing a grouped connector in world coords.
 *
 * The math matches `applyInverseMatrix` in model/group.ts but returns
 * the raw a/b/c/d/tx/ty fields needed by the canvas API.
 *
 * Returns `null` instead of throwing when the matrix is singular
 * (det ≈ 0) — this lives in the render hot path and a throw inside
 * `drawConnector` would escape `drawElement`'s try/finally and abort
 * the rest of `drawSlide`'s element loop, blanking the slide. A
 * degenerate group should drop the connector silently and let the
 * rest of the slide paint; the offending group has bigger problems
 * the user can see and fix separately.
 */
function invertGroupTransform(t: GroupTransform): {
  a: number; b: number; c: number; d: number; tx: number; ty: number;
} | null {
  const det = t.a * t.d - t.b * t.c;
  if (Math.abs(det) < 1e-9) return null;
  return {
    a:  t.d / det,
    b: -t.b / det,
    c: -t.c / det,
    d:  t.a / det,
    tx: -(t.d * t.tx - t.c * t.ty) / det,
    ty:  (t.b * t.tx - t.a * t.ty) / det,
  };
}
