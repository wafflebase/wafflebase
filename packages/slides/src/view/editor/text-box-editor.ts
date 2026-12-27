/**
 * Slides-side wrapper around `initializeTextBox` from @wafflebase/docs.
 *
 * Builds a per-textbox container + canvas inside the slides editor's
 * existing selection overlay, positioned to the text element's frame
 * (`frame * scale`), then hands off the rich-text editing surface to
 * `initializeTextBox`. Routes commit/cancel back to the editor.
 *
 * The container is positioned absolutely inside the overlay (which the
 * slides editor already manages); its `pointer-events` are enabled so
 * clicks land on the text-box rather than passing through to the
 * canvas underneath. The canvas backing the text-box uses the same
 * logical width/height as the slide-frame in slide-coords, but its
 * actual host pixel size is `frame * scale` so 1 logical pixel inside
 * the text editor maps to 1 host pixel — keeping `findPositionAtPixel`
 * math identity-aligned with the rendered glyphs.
 *
 * No CRDT here yet — that's T5. The wrapper just calls onCommit with
 * the new Block[] snapshot; the editor writes it back through
 * `store.withTextElement`.
 *
 * Refs: docs/tasks/active/20260507-slides-phase5a-plan.md Task 4.
 */
import { SELECTION_COLOR } from './chrome-colors';
import { isImeKeyEvent, matchesAny } from '@wafflebase/core/keymap';
import {
  initializeTextBox,
  CanvasTextMeasurer,
  docsKeyCombos,
  DEFAULT_INLINE_STYLE,
  effectiveBlockSpacing,
  laidOutLineHeight,
  type Block,
  type TextBoxEditorAPI,
  type InlineStyle,
  type BlockStyle,
  type BlockType,
  type HeadingLevel,
  type ColorResolver,
  type SilhouettePainter,
  type TextPaintResolver,
  type DocsKeyCommand,
} from '@wafflebase/docs';
import type {
  AutofitMode,
  Element,
  Frame,
  TextBody,
  TextDirection,
  VerticalAnchorMode,
} from '../../model/element';
import { computeAutofitScale, scaleBlocks } from '../../model/autofit';
import {
  aliasBlockFonts,
  deckFontAliases,
  deckFontsFor,
  newDeckFonts,
  type DeckFont,
} from '../../model/deck-fonts';
import { collectBlockFontFamilies } from '../../model/font-usage';
import { textLayoutOptions } from '../../model/text-flow';
import { getOrLoadImage } from '../canvas/image-cache';
import { REGION_MAX_SIDE, regionRasterSize } from '../canvas/raster-size';
import { readTextFonts, writeTextFonts } from './interactions/clipboard';
import { resizeFrameToSize } from './interactions/resize';

/** Docs chords swallowed and prevented inside a slides text box. */
const SWALLOWED_BLOCK: ReadonlyArray<DocsKeyCommand> = ['strikethrough', 'pageBreak'];
/** Docs chords kept from docs but left to the browser (its find bar). */
const SWALLOWED_PASS_THROUGH: ReadonlyArray<DocsKeyCommand> = ['find', 'findReplace'];
/** Every docs command a slides text box does not run. */
export const SLIDES_SWALLOWED_DOCS_COMMANDS: ReadonlyArray<DocsKeyCommand> = [
  ...SWALLOWED_BLOCK,
  ...SWALLOWED_PASS_THROUGH,
];

/**
 * Logical-px inset applied to a text-capable element's frame when
 * computing the cursor "text region" for hover feedback. Purely a
 * cursor affordance — does NOT influence where the contenteditable
 * mounts (the box still uses the full frame).
 */
export const HOVER_TEXT_REGION_INSET_PX = 6;

/**
 * Compute the text-region rectangle for a text-capable element. Returns
 * the frame inset by HOVER_TEXT_REGION_INSET_PX on every side, or null
 * if the element does not have a text body.
 *
 * Used by cursor hover feedback to distinguish between the "text region"
 * and the border padding of a selected text-capable element.
 */
export function getTextRegionRect(
  element: Element,
  frame: Frame,
): { x: number; y: number; w: number; h: number } | null {
  let hasTextBody = false;
  if (element.type === 'text') {
    hasTextBody = true;
  } else if (element.type === 'shape') {
    const text = (element.data as { text?: unknown }).text;
    hasTextBody =
      text !== undefined &&
      Array.isArray((text as { blocks?: unknown }).blocks) &&
      (text as { blocks: unknown[] }).blocks.length > 0;
  } else if (element.type === 'table') {
    // Every TableCell carries a TextBody; the cursor I-beam should
    // engage over the entire table in P1. Cell-level routing (different
    // I-beam region per cell, distinct hit-test for cell borders) is
    // wired alongside cell-range selection in P3.
    hasTextBody = true;
  }
  if (!hasTextBody) return null;
  const w = Math.max(0, frame.w - 2 * HOVER_TEXT_REGION_INSET_PX);
  const h = Math.max(0, frame.h - 2 * HOVER_TEXT_REGION_INSET_PX);
  if (w === 0 || h === 0) return null;
  return {
    x: frame.x + HOVER_TEXT_REGION_INSET_PX,
    y: frame.y + HOVER_TEXT_REGION_INSET_PX,
    w,
    h,
  };
}

/**
 * Measurer for the live "shrink" scale computation. Module-scope so its
 * font-metrics cache is shared across edit sessions; one mount lives only
 * as long as one edit session, so there's no per-instance state to leak.
 */
const autofitMeasurer = new CanvasTextMeasurer();

export interface MountSlidesTextBoxOptions {
  /** The slides editor's selection overlay. The wrapper appends a child container. */
  overlay: HTMLDivElement;
  /** Element frame in slide-logical (1920×1080) coordinates. */
  frame: Frame;
  /** Host pixels per logical slide pixel. */
  scale: number;
  /** Initial content. */
  blocks: Block[];
  /** Called on blur with the new Block[]. The editor commits via store.withTextElement. */
  onCommit: (blocks: Block[], fonts?: readonly DeckFont[]) => void;
  /**
   * Called when Escape is pressed, BEFORE onCommit fires via the blur path.
   * The slides editor keeps the edit on Escape, so it ignores this.
   */
  onCancel: () => void;
  /**
   * Called when the user presses Cmd/Ctrl+K. The slides shell opens a
   * link popover anchored near the caret. Forwarded straight through
   * to the docs text-box, which wires it to the inner `TextEditor`.
   */
  onLinkRequest?: () => void;
  /** Offered every link the user follows; `true` when the host took it. */
  onFollowLink?: (href: string) => boolean;
  /**
   * Fired (logical px) when the docs editor's content height changes.
   * The wrapper has already resized its container/canvas and called
   * `setContentHeight` by the time this fires; the slides editor uses it
   * to persist the fitted frame height at commit time.
   */
  onContentHeightChange?: (contentHeight: number) => void;
  /**
   * Autofit mode of the text element. Drives which behavior the editor
   * wires:
   * - 'shrink' → fonts auto-scale down to fit the fixed box
   *   (`transformLayoutBlocks`); the box does NOT auto-grow.
   * - 'grow' (and absent, the pre-autofit default) → box height tracks
   *   content via `onContentHeightChange`.
   * - 'none' → fixed box, no scaling, text overflows.
   */
  autofit?: AutofitMode;
  /** `autofitLimit` of the body, for the blocks being edited. */
  autofitLimit?: (blocks: Block[]) => number | undefined;
  /**
   * Override `autofit`'s default canvas-grow behavior. The docs
   * text-box normally grows its canvas to fit content for both `'grow'`
   * and `'none'` autofit so live typing isn't clipped (`'shrink'`
   * scales fonts instead). For shape inline text that growth breaks
   * vertical-anchor alignment: the editor canvas shrinks to text height
   * and anchors at originY=0, while the renderer keeps the original
   * inner-frame height and anchors text in the middle — producing a
   * visible "jump" between editing and committed positions.
   *
   * Set `'never'` to force the editor canvas to stay at the mount-time
   * `frame.h`. Text overflows during typing identically to how it
   * overflows after commit, and the middle/bottom anchors keep their
   * intended position. Use for shape text editing; leave undefined for
   * text elements (preserves the prior auto-grow behavior).
   */
  growMode?: 'auto' | 'never';
  /**
   * Vertical anchor of the text element. Forwarded to the docs text-box
   * editor so the in-place editor positions text at the same y as the
   * committed slide canvas. Mirrors OOXML `<a:bodyPr anchor>`. Absent ⇒
   * top, matching pre-feature behaviour.
   */
  verticalAnchor?: VerticalAnchorMode;
  /** `'none'` lets lines run past the box, as `TextBody.wrap` paints them. */
  wrap?: 'none';
  /** `TextBody.direction`; `frame` is already turned, this picks the upright glyphs. */
  direction?: TextDirection;
  /** `TextBody.columns`, filled to the height of `frame`. */
  columns?: TextBody['columns'];
  /** `TextBody.anchorCenter`. */
  anchorCenter?: boolean;
  /** `TextBody.fontBaseline`. */
  fontBaseline?: boolean;
  /**
   * Theme-aware color resolver built from the deck's active theme (see
   * `makeColorResolver` in the canvas text-renderer). Forwarded to the
   * docs text-box so in-place editing paints text in the same theme
   * color as the committed slide canvas. Omitted → docs default (literal
   * strings), which renders dark-theme text as black.
   */
  colorResolver?: ColorResolver;
  /** Paints colors that stand for a gradient or pattern. */
  textPaint?: (ctx: CanvasRenderingContext2D) => TextPaintResolver;
  /** Paints inner shadows and reflections of runs. */
  silhouette?: SilhouettePainter;
  /**
   * Deck-level pre-scale (from `deckFontScale(meta)`). Composed into
   * `transformLayoutBlocks` so the in-place editor renders text at the
   * same px size as the committed slide canvas. Absent / `1` ⇒ docs
   * default 96-DPI conversion only.
   */
  fontScale?: number;
  /** The deck's embedded fonts (`meta.fonts`). */
  deckFonts?: readonly DeckFont[];
  /**
   * Text pasted into the box brought embedded fonts the deck lacks. The host
   * loads them while the box is open; the ones the text still uses are
   * handed to `onCommit`.
   */
  onPasteFonts?: (fonts: readonly DeckFont[]) => void;
  /**
   * P2.6 — Optional text to insert at the caret on the first `focus()`
   * call. Used by the type-to-edit keyboard rule so the printable key
   * that triggered the entry actually lands in the freshly-mounted box
   * (otherwise the user has to retype it). Inserted exactly once; later
   * `focus()` calls are unaffected.
   *
   * See docs/design/slides/slides-hover-and-text-edit-entry.md § P2.6.
   */
  initialText?: string;
  /**
   * Paint surface for fixed boxes whose text can overflow — shapes and
   * table cells (`growMode: 'never'`). When set, the editing canvas is
   * enlarged to `width × height` (logical px) and positioned so the box
   * sits `left` px from its left edge and `top` px from its top, letting
   * overflowing text paint in EVERY direction exactly as the committed
   * slide renderer does (which clips only at the slide edge). Slides
   * passes the whole slide rect, so the editing canvas mirrors the
   * committed slide canvas one-to-one; a board passes a surface centered on
   * the box, since its plane has no edges.
   *
   * The interactive box stays `frame`-sized: the container keeps the
   * outline + mouse listeners (all pointer math is container-relative),
   * and the enlarged canvas is `pointer-events: none` so clicks past the
   * box still fall through to "click-outside-to-commit". `contentWidth/
   * Height` stay `frame.w/h`, so wrapping and the vertical anchor are
   * unaffected; `left`/`top` flow through to the docs editor's
   * `paintOriginX/Y` so the box content still lands at the box position.
   * Omitted for auto-growing text elements, which never overflow.
   */
  overflowBounds?: { left: number; top: number; width: number; height: number };
  /**
   * Largest bitmap the editing canvas may take, in device px. Past it the
   * bitmap gets coarser. Default: what Chrome and desktop Safari paint.
   */
  maxCanvasArea?: number;
  /**
   * Host-pixel pan offset added on top of `frame * scale` when
   * positioning the editing container. Mirrors the slides editor's
   * `overlayPan()` (board infinite-canvas viewport pan) so the in-place
   * editing surface stays aligned with the committed slide render when
   * the board is panned. Omitted / `0` ⇒ identical to pre-board slides
   * behavior.
   */
  panX?: number;
  /** See `panX`. */
  panY?: number;
}

/** An axis-aligned box in client (CSS viewport) pixels. */
export interface ClientBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface SlidesTextBoxEditor {
  /** Returns true while the underlying TextBoxEditorAPI is mounted. */
  isEditing(): boolean;
  /** Programmatic focus into the hidden textarea. */
  focus(): void;
  /**
   * Tear down: detach the docs text-box, remove the container from
   * the overlay. Does NOT trigger commit by itself — call `commit()`
   * first or rely on the blur path before detach.
   * Idempotent.
   */
  detach(): void;
  /**
   * Force a commit + detach. Useful for the editor's "click outside"
   * path where the user moved focus without blurring the textarea.
   */
  commit(): void;
  /**
   * The container DOM node (so the slides editor can hit-test
   * "click inside the editing text-box vs outside" cheaply).
   */
  readonly container: HTMLDivElement;
  /** Follow the host's zoom and pan while the box stays open. */
  setPlacement(placement: { scale: number; panX: number; panY: number }): void;
  /** The caret in client pixels, or null when it has no position. */
  getCaretRect(): ClientBox | null;

  // ─── Text-formatting surface (mirrors TextBoxEditorAPI) ───────────────────
  // Delegated straight through to the underlying docs TextBoxEditorAPI so
  // shared text-formatting toolbar components can drive the slides text-box
  // editor via the same `TextFormattingEditor` interface as the docs editor.

  getSelectionStyle(): Partial<InlineStyle>;
  getRangeStyleSummary(): {
    bold?: boolean | 'mixed';
    italic?: boolean | 'mixed';
    underline?: boolean | 'mixed';
    strikethrough?: boolean | 'mixed';
    fontFamily?: string | 'mixed';
    fontSize?: number | 'mixed';
    color?: InlineStyle['color'] | 'mixed';
    backgroundColor?: InlineStyle['backgroundColor'] | 'mixed';
    superscript?: boolean | 'mixed';
    subscript?: boolean | 'mixed';
  };
  applyStyle(style: Partial<InlineStyle>): void;
  /**
   * Step the font size of every inline run intersecting the current
   * selection by `delta`, relative to each run's own effective size.
   * Delegates straight to the underlying docs `EditorAPI`. See
   * docs-font-controls.md (issue #343).
   */
  stepSelectionFontSize(delta: number, clamp: (n: number) => number): void;
  clearInlineFormatting(): void;
  applyBlockStyle(style: Partial<BlockStyle>): void;
  getBlockType(): { type: BlockType; headingLevel?: HeadingLevel; listKind?: 'ordered' | 'unordered'; listLevel?: number };
  getBlockStyle(): Partial<BlockStyle>;
  setBlockType(type: BlockType, opts?: { headingLevel?: HeadingLevel; listKind?: 'ordered' | 'unordered'; listLevel?: number }): void;
  toggleList(kind: 'ordered' | 'unordered'): void;
  indent(): void;
  outdent(): void;
  insertLink(url: string): void;
  removeLink(): void;
  getLinkAtCursor(): string | undefined;
  requestLink(): void;
  undo(): void;
  redo(): void;
  /**
   * Register a cursor-move listener. Returns an unsubscribe function.
   *
   * Multi-listener at the slides wrapper layer (the underlying docs
   * `TextBoxEditorAPI.onCursorMove` is single-callback). Slides
   * editor.ts uses this for cell-boundary navigation; the slides
   * toolbar uses it to refresh inline-style controls. A single-callback
   * delegate would clobber whichever consumer registered second.
   */
  onCursorMove(
    cb: (
      pos: { blockId: string; offset: number },
      selection?:
        | {
            anchor: { blockId: string; offset: number };
            focus: { blockId: string; offset: number };
          }
        | null,
    ) => void,
  ): () => void;
}

/** Baseline offset and descent the text painter centres in a line, in em. */
const ASCENT_EM = 0.8;
const DESCENT_EM = 0.25;
/** Height of accented capitals over the baseline, in em. */
const TALL_ASCENT_EM = 1;

/**
 * Px by which letters can leave the text when its lines are tight: under the
 * last one (`BlockStyle.tightLines`), or with `fontBaseline` over the first.
 * A growing box is exactly as tall as its lines, so its canvas needs this much
 * more or the letters are cut off during an edit.
 */
function tightLineRoom(blocks: readonly Block[], fontScale: number, fontBaseline: boolean): number {
  let room = 0;
  for (const block of blocks) {
    const { style, inlines } = block;
    if ((style?.tightLines !== true && !fontBaseline) || style?.lineHeightPt) continue;
    // Resolved as layout does: a stored block may lack a usable `lineHeight`.
    const line = laidOutLineHeight(effectiveBlockSpacing(block).lineHeight, style?.tightLines);
    const outside = fontBaseline
      ? TALL_ASCENT_EM - (line - DESCENT_EM)
      : (line + ASCENT_EM) / 2 + DESCENT_EM - line;
    for (const inline of inlines ?? []) {
      const pt = inline.style?.fontSize ?? DEFAULT_INLINE_STYLE.fontSize ?? 11;
      room = Math.max(room, outside * pt * fontScale * (96 / 72));
    }
  }
  return room;
}

export function mountSlidesTextBox(opts: MountSlidesTextBoxOptions): SlidesTextBoxEditor {
  const { overlay, frame, blocks, onCommit, onCancel, onLinkRequest, onContentHeightChange, colorResolver, autofit, autofitLimit, verticalAnchor, growMode, initialText, overflowBounds } = opts;
  let scale = opts.scale;
  // Board infinite-canvas pan (host px), added on top of `frame * scale`.
  // Absent for plain slides, where the overlay itself isn't panned.
  let panX = opts.panX ?? 0;
  let panY = opts.panY ?? 0;
  // Deck-level font pre-scale (from `deckFontScale(meta)`). Composed
  // ahead of shrink-autofit so the editor reads the same effective
  // font size the committed canvas paints. Defaults to `1` so existing
  // call sites that don't pass this opt keep the prior behavior.
  const fontScale = opts.fontScale ?? 1;
  const layoutOptions = textLayoutOptions(opts, frame.h);
  // The deck's embedded fonts plus those text pasted into this box brought.
  let deckFonts: readonly DeckFont[] = opts.deckFonts ?? [];
  let pastedFonts: readonly DeckFont[] = [];

  // Two related but separate flags:
  // - allowEditorGrow: the editing canvas grows to fit content while the
  //   user types. 'grow' and 'none' both opt in; only 'shrink' keeps the
  //   editing surface fixed (it scales fonts instead). A `growMode:
  //   'never'` opt-in forces this off — used for shape inline text where
  //   the canvas must stay at the mount-time height so vertical-anchor
  //   math agrees with the post-commit renderer (otherwise the editor
  //   shrinks the canvas to text height + originY=0 and the renderer
  //   anchors text in the middle of the unchanged inner frame, producing
  //   a visible "jump" between edit and committed positions).
  // - isGrow: the grown height is committed back to frame.h on exit. Only
  //   true autofit-grow does this; 'none' shows overflow live but keeps
  //   the saved box, so post-commit the slide renderer paints the overflow
  //   below the frame just as it did before the edit.
  const allowEditorGrow = growMode === 'never' ? false : autofit !== 'shrink';
  const isGrow = autofit !== 'shrink' && autofit !== 'none' && growMode !== 'never';
  const isShrink = autofit === 'shrink';

  // Container positioned over the element frame in host-pixel space.
  const container = document.createElement('div');
  container.className = 'wfb-slides-text-box-editor';
  container.style.position = 'absolute';
  // Capture pointer events so clicks land on the text-box (the overlay
  // itself has `pointer-events: none`; we re-enable them on the editing
  // container so it intercepts clicks before they reach the slide canvas).
  container.style.pointerEvents = 'auto';
  // Match handle outline so users see they're in edit mode.
  container.style.outline = `1px dashed ${SELECTION_COLOR}`;
  container.style.outlineOffset = '0';
  // Apply rotation if the element is rotated. Rotation is around the
  // frame center — same convention as the slide renderer.
  if (frame.rotation !== 0) {
    container.style.transform = `rotate(${frame.rotation}rad)`;
    container.style.transformOrigin = 'center';
  }
  overlay.appendChild(container);

  // Paint surface (logical px). For auto-growing text elements this is
  // exactly the frame. For fixed boxes (shape / cell) the caller may pass
  // `overflowBounds` to mount a LARGER canvas with the box positioned
  // `left`/`top` px inside it, so text that overflows the box is painted
  // live in every direction — matching the committed slide renderer,
  // which paints cell/shape overflow with no per-box clip. `contentWidth/
  // Height` below stay `frame.w/h` so wrapping and the vertical anchor are
  // unchanged; `left`/`top` become the docs editor's `paintOriginX/Y`.
  const canvasLogicalW = overflowBounds ? overflowBounds.width : frame.w;
  // Kept current by `transformLayoutBlocks`, as edits change the font sizes.
  let descenderRoom = 0;
  // The origin of the paint is fixed at mount, so this one is not.
  let ascenderRoom = 0;
  if (allowEditorGrow) {
    if (!opts.fontBaseline) descenderRoom = tightLineRoom(blocks, fontScale, false);
    else if (!overflowBounds) ascenderRoom = Math.ceil(tightLineRoom(blocks.slice(0, 1), fontScale, true));
  }
  const paintH = overflowBounds ? overflowBounds.height : frame.h;
  const canvasLogicalH = paintH + ascenderRoom + descenderRoom;
  const padLeft = overflowBounds ? overflowBounds.left : 0;
  const padTop = overflowBounds ? overflowBounds.top : ascenderRoom;
  const overflowing =
    canvasLogicalW > frame.w || canvasLogicalH > frame.h || padLeft > 0 || padTop > 0;

  const canvas = document.createElement('canvas');
  // CSS size (host pixels) = surface * scale; bitmap pixel size also
  // accounts for devicePixelRatio so high-DPI displays paint at native
  // resolution instead of being upscaled by the browser (which would
  // produce blurry text). The text-box editor's paint path then scales
  // its draws by `dpr` so logical text-box coords still map 1:1 to host
  // CSS pixels.
  const browserDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  // The bitmap's effective dpr, set by `sizeCanvas`.
  let dpr = browserDpr;
  canvas.style.display = 'block';
  if (overflowing) {
    // Position the enlarged canvas so the box (the container's content
    // box at 0,0) sits `left`/`top` px inside it — the canvas extends up
    // and to the left as well as down/right. `paintOriginX/Y` below shift
    // the docs paint by the same amount, so the box content lands exactly
    // at the container origin while overflow spills into the surrounding
    // canvas area.
    canvas.style.position = 'absolute';
    // Let clicks in the overflow region fall through to the slide canvas
    // so "click outside the box to commit" still fires; the container
    // (still frame-sized) keeps the mouse listeners for in-box cursor
    // placement. The container carries the I-beam now — the docs editor
    // sets the text cursor on the canvas, which no longer takes events.
    canvas.style.pointerEvents = 'none';
    container.style.cursor = 'text';
  }
  container.appendChild(canvas);

  // Height the content grew the box to; null until it reports one.
  let grownH: number | null = null;
  /** The box in logical px, as painted now. */
  const boxFrame = (): Frame => {
    if (grownH === null) return frame;
    // The container rotates about its own centre, so growing it with
    // `left`/`top` pinned moves the painted centre of a rotated box — away
    // from the frame the grow commit writes, which anchors the unrotated
    // top-left (#1039). Track that same anchor live so the editing surface,
    // the canvas underlay and the committed render agree. No-op at
    // rotation 0.
    return isGrow ? resizeFrameToSize(frame, frame.w, grownH) : { ...frame, h: grownH };
  };
  const placeContainer = (): void => {
    const box = boxFrame();
    container.style.left = `${box.x * scale + panX}px`;
    container.style.top = `${box.y * scale + panY}px`;
    container.style.width = `${box.w * scale}px`;
    container.style.height =
      grownH === null ? `${box.h * scale}px` : `${Math.max(1, Math.round(box.h * scale))}px`;
  };
  /**
   * Size the canvas and its bitmap, and set `dpr` to match. A large box at a
   * high zoom would need a bitmap the browser cannot paint; a coarser one is
   * soft but shows the text. Resizing the bitmap clears it: the caller
   * repaints.
   */
  const sizeCanvas = (): void => {
    const cssW = Math.max(1, Math.round(canvasLogicalW * scale));
    const cssH = Math.max(1, Math.round(((grownH ?? paintH) + ascenderRoom + descenderRoom) * scale));
    const raster = regionRasterSize(
      { w: cssW, h: cssH },
      browserDpr,
      REGION_MAX_SIDE,
      opts.maxCanvasArea ?? REGION_MAX_SIDE ** 2,
    );
    canvas.width = raster.width;
    canvas.height = raster.height;
    dpr = raster.scale;
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    if (overflowing) {
      canvas.style.left = `${-padLeft * scale}px`;
      canvas.style.top = `${-padTop * scale}px`;
    }
  };
  placeContainer();
  sizeCanvas();

  let mounted = true;
  let committedAlready = false;
  // P2.6 — `initialText` is forwarded into the docs editor exactly once,
  // on the first `focus()` call after mount. Tracked here so re-focusing
  // a long-lived edit session (e.g. focus toggling during a toolbar
  // click) doesn't re-inject the same character.
  let initialTextPending = initialText !== undefined && initialText !== '';

  // Multi-listener cursor-move fan-out. The underlying docs
  // `TextBoxEditorAPI.onCursorMove` is single-callback (overwrites the
  // slot), but multiple consumers register here (editor.ts cell-boundary
  // navigation, the slides toolbar's inline-style refresh). We re-install
  // the docs-level callback on every add so any external code that
  // clobbers the docs slot is silently corrected on the next subscribe.
  type CursorMoveListener = Parameters<SlidesTextBoxEditor['onCursorMove']>[0];
  const cursorMoveListeners = new Set<CursorMoveListener>();
  const dispatchCursorMove: CursorMoveListener = (pos, selection) => {
    // Snapshot listeners so a listener calling its own unsubscribe (or
    // registering a new one) during dispatch can't loop or skip peers.
    for (const listener of [...cursorMoveListeners]) {
      try {
        listener(pos, selection);
      } catch (err) {
        // One bad listener shouldn't DoS the others. Logged rather than
        // swallowed so regressions surface in dev.
        console.error('[SlidesTextBoxEditor] cursorMove listener threw', err);
      }
    }
  };

  const handleCommit = (next: Block[]): void => {
    if (committedAlready) return;
    committedAlready = true;
    onCommit(next, deckFontsFor(pastedFonts, collectBlockFontFamilies(next)));
  };

  const handleCancel = (): void => {
    onCancel();
  };

  // NOTE: the `onContentHeightChange` callback below references `api`. That
  // is safe only because `initializeTextBox` never fires it synchronously
  // during construction — its first paint goes through `requestRender()`
  // (rAF/microtask), so the callback always runs after this `const` binds.
  // If the docs editor ever fires it synchronously, forward-declare `api`.
  const api: TextBoxEditorAPI = initializeTextBox({
    container,
    canvas,
    blocks,
    // Pass the LOGICAL slide-frame dimensions as content size (not the
    // host-CSS-scaled values). This keeps the editor's text rendered
    // at the same logical font sizes the slide canvas uses, so
    // committed text on the slide canvas matches what the user saw
    // while editing — no font-size jump on commit.
    //
    // The effective `dpr` we pass is `browser dpr * slide scale`:
    // the docs text-box scales its ctx by this, mapping logical
    // coords (contentWidth) onto the device-pixel canvas bitmap
    // (`cssW * browser dpr` = `frame.w * scale * browser dpr`).
    contentWidth: frame.w,
    contentHeight: frame.h,
    // Shift the docs paint so the box content lands at the container
    // origin even though the canvas extends `padLeft`/`padTop` px above
    // and to the left (overflow paint room). Both 0 for the frame-sized
    // canvas (no overflowBounds).
    paintOriginX: padLeft,
    paintOriginY: padTop,
    dpr: dpr * scale,
    // The container CSS size is `frame * scale` host pixels but
    // `contentWidth/Height` are in logical pixels — pass `scale` so the
    // docs editor's pointer math divides clicks back into the logical
    // coord space `run.x` lives in. Without this, clicks at scale != 1
    // land at offset 0 (especially visible with center/right alignment
    // because `localX < firstRun.x` snaps to the start of the line).
    scale,
    onCommit: handleCommit,
    onCancel: handleCancel,
    onLinkRequest,
    onFollowLink: opts.onFollowLink,
    textPaint: opts.textPaint,
    silhouette: opts.silhouette,
    // Grow the editor surface for both 'grow' and 'none' modes so the
    // text the user is typing never gets clipped. 'shrink' keeps the
    // surface fixed because it scales fonts instead (transformLayoutBlocks
    // below). Only 'grow' propagates the new height back to frame.h —
    // 'none' shows the overflow live during edit and leaves the saved box
    // alone so the post-commit render matches the pre-edit frame.
    onContentHeightChange: allowEditorGrow
      ? (h: number): void => {
          // Grow/shrink the editing surface to fit content. Width is fixed;
          // only height tracks. Resizing the canvas clears its bitmap —
          // setContentHeight then schedules a repaint at the new size.
          const targetH = Math.max(1, h);
          grownH = targetH;
          placeContainer();
          sizeCanvas();
          api.setContentHeight(targetH, dpr * scale);
          if (isGrow) onContentHeightChange?.(targetH);
        }
      : undefined,
    layoutOptions,
    // Layout-block transform chain:
    //   1. Pre-scale by the deck's `fontScale` so 52 pt occupies the
    //      same px proportion as the committed canvas (PPTX decks at
    //      non-default physical sizes).
    //   2. Then, for `shrink` autofit, scale fonts further to fit the
    //      fixed box. Same composition runs in `paintTextBody`, keeping
    //      the editing surface pixel-identical to the committed paint.
    // Embedded fonts are pointed at the deck's own faces first, so both
    // steps measure with them.
    transformLayoutBlocks: (bs): Block[] => {
      if (allowEditorGrow && !opts.fontBaseline) descenderRoom = tightLineRoom(bs, fontScale, false);
      const deckScaled = scaleBlocks(aliasBlockFonts(bs, deckFontAliases(deckFonts)), fontScale);
      if (!isShrink) return deckScaled;
      try {
        const s = computeAutofitScale(
          deckScaled,
          autofitMeasurer,
          frame.w,
          frame.h,
          0,
          layoutOptions,
          autofitLimit?.(bs),
        );
        return s === 1 ? deckScaled : scaleBlocks(deckScaled, s);
      } catch {
        // Measurement unavailable (e.g. a canvas-less headless env);
        // fall back to deck-scaled blocks rather than failing the mount.
        return deckScaled;
      }
    },
    colorResolver,
    getImage: getOrLoadImage,
    verticalAnchor,
    rotation: frame.rotation,
  });

  // Docs chords the slides text box must not run. Read from docs' own
  // keymap so the two cannot drift; `SLIDES_SWALLOWED_DOCS_COMMANDS` is
  // also what the shortcut-catalog drift test subtracts.
  //  - strikethrough: the slides toolbar deliberately omits the toggle
  //    (docs/design/slides/slides-toolbar-redesign.md), so the style would
  //    land with no UI to read or clear it — swallowed (preventDefault).
  //  - pageBreak: a slide text box has no pages — swallowed.
  //  - find / findReplace: slides wires no find UI, and docs claims the
  //    chord anyway — stopped before docs sees it but NOT prevented, so the
  //    browser's own find opens.
  // The listener is a capture listener on the same textarea docs binds,
  // so `stopImmediatePropagation` (not just `stopPropagation`) is what
  // keeps docs' bubble listener on that target from running.
  const textareaEl = container.querySelector(
    'textarea',
  ) as HTMLTextAreaElement | null;
  const blockedCombos = SWALLOWED_BLOCK.flatMap((c) => docsKeyCombos(c));
  const passThroughCombos = SWALLOWED_PASS_THROUGH.flatMap((c) => docsKeyCombos(c));
  const swallowDocsShortcut = (e: KeyboardEvent): void => {
    if (isImeKeyEvent(e)) return;
    if (matchesAny(e, blockedCombos)) {
      e.preventDefault();
      e.stopImmediatePropagation();
    } else if (matchesAny(e, passThroughCombos)) {
      e.stopImmediatePropagation();
    }
  };
  if (textareaEl) {
    textareaEl.addEventListener('keydown', swallowDocsShortcut, true);
    // After docs' own copy and cut handlers, which write the text; before its
    // paste handler, whose first layout then already has the fonts.
    const copyFonts = (e: ClipboardEvent): void => {
      if (e.clipboardData) writeTextFonts(e.clipboardData, deckFonts);
    };
    textareaEl.addEventListener('copy', copyFonts);
    textareaEl.addEventListener('cut', copyFonts);
    textareaEl.addEventListener('paste', (e) => {
      if (!e.clipboardData) return;
      const added = newDeckFonts(deckFonts, readTextFonts(e.clipboardData));
      if (added.length === 0) return;
      deckFonts = [...deckFonts, ...added];
      pastedFonts = [...pastedFonts, ...added];
      opts.onPasteFonts?.(added);
    }, true);
  }

  return {
    isEditing(): boolean {
      return mounted;
    },
    focus(): void {
      api.focus();
      // P2.6 — Forward the printable key that triggered text-edit entry
      // via the typed `api.insertText`, which routes through
      // `TextEditor.docInsertText` at the current caret position. The
      // flag is consumed BEFORE the call so a re-entrant focus()
      // triggered by handleFocus/render side effects doesn't re-inject;
      // it is restored if the call throws so a later `focus()` can retry.
      // Was previously a textarea + synthetic `input` hack — brittle to
      // future `inputType` gating, racy against the textarea lookup, and
      // it routed a lone Hangul jamo through the software-Hangul
      // assembler (starting an unintended composition). See findings #6,
      // #7, #8 in the code-review report on this PR.
      if (initialTextPending && initialText !== undefined && initialText !== '') {
        initialTextPending = false;
        try {
          api.insertText(initialText);
        } catch (err) {
          // Restore the flag so a follow-up focus() can retry; surface the
          // error for diagnosis rather than silently dropping the key.
          initialTextPending = true;
          throw err;
        }
      }
    },
    commit(): void {
      // Commit directly rather than via blur: with focus parked on a
      // keepalive toolbar control the textarea is already blurred and
      // its focusout skipped the commit, so `blur()` would be a no-op and
      // the box would never close. `committedAlready` guards duplicates.
      api.commit();
    },
    detach(): void {
      if (!mounted) return;
      mounted = false;
      api.detach();
      container.remove();
    },
    container,

    setPlacement(next): void {
      const rescaled = next.scale !== scale;
      ({ scale, panX, panY } = next);
      placeContainer();
      if (!rescaled) return;
      sizeCanvas();
      api.setScale(scale, dpr * scale);
    },
    getCaretRect(): ClientBox | null {
      const caret = api.getCaretRect();
      if (!caret) return null;
      const box = boxFrame();
      const origin = overlay.getBoundingClientRect();
      const cos = Math.cos(frame.rotation);
      const sin = Math.sin(frame.rotation);
      // The box turns about its centre.
      const toClient = (x: number, y: number) => {
        const dx = x - box.w / 2;
        const dy = y - box.h / 2;
        return {
          x: origin.left + panX + (box.x + box.w / 2 + dx * cos - dy * sin) * scale,
          y: origin.top + panY + (box.y + box.h / 2 + dx * sin + dy * cos) * scale,
        };
      };
      const a = toClient(caret.x, caret.y);
      const b = toClient(caret.x, caret.y + caret.height);
      return {
        left: Math.min(a.x, b.x),
        top: Math.min(a.y, b.y),
        right: Math.max(a.x, b.x),
        bottom: Math.max(a.y, b.y),
      };
    },

    // ── Formatting surface — delegate straight through to docs TextBoxEditorAPI ─
    getSelectionStyle(): Partial<InlineStyle> {
      return api.getSelectionStyle();
    },
    getRangeStyleSummary() {
      return api.getRangeStyleSummary();
    },
    applyStyle(style: Partial<InlineStyle>): void {
      api.applyStyle(style);
    },
    stepSelectionFontSize(delta: number, clamp: (n: number) => number): void {
      api.stepSelectionFontSize(delta, clamp);
    },
    clearInlineFormatting(): void {
      api.clearInlineFormatting();
    },
    applyBlockStyle(style: Partial<BlockStyle>): void {
      api.applyBlockStyle(style);
    },
    getBlockType(): { type: BlockType; headingLevel?: HeadingLevel; listKind?: 'ordered' | 'unordered'; listLevel?: number } {
      return api.getBlockType();
    },
    getBlockStyle(): Partial<BlockStyle> {
      return api.getBlockStyle();
    },
    setBlockType(type: BlockType, opts?: { headingLevel?: HeadingLevel; listKind?: 'ordered' | 'unordered'; listLevel?: number }): void {
      api.setBlockType(type, opts);
    },
    toggleList(kind: 'ordered' | 'unordered'): void {
      api.toggleList(kind);
    },
    indent(): void {
      api.indent();
    },
    outdent(): void {
      api.outdent();
    },
    insertLink(url: string): void {
      api.insertLink(url);
    },
    removeLink(): void {
      api.removeLink();
    },
    getLinkAtCursor(): string | undefined {
      return api.getLinkAtCursor();
    },
    requestLink(): void {
      api.requestLink();
    },
    undo(): void {
      api.undo();
    },
    redo(): void {
      api.redo();
    },
    onCursorMove(cb): () => void {
      cursorMoveListeners.add(cb);
      // Re-install on every add (idempotent at the docs side — just
      // overwrites the single-slot callback). Cheap and protects against
      // any external code that calls api.onCursorMove between subscribes.
      api.onCursorMove(dispatchCursorMove);
      return () => {
        cursorMoveListeners.delete(cb);
      };
    },
  };
}
