/**
 * PPTX slide + notes-slide serializer.
 *
 * `slideToXml` assembles a complete `<p:sld>` XML string from a `Slide`
 * model object. It handles:
 *   - The spTree boilerplate (nvGrpSpPr / grpSpPr roots).
 *   - Post-processing cNvPr id assignment: every element serializer emits
 *     `<p:cNvPr id="0" name="ELEMENT_ID">`. We scan the serialized spTree
 *     body in document order, replacing each `id="0"` with an incrementing
 *     integer starting at 2 (1 is reserved for the spTree root itself) and
 *     building a `spidMap: Map<string, number>` from element id → integer for
 *     animation targeting.
 *   - Transition + timing (animation) XML appended after `<p:cSld>`.
 *
 * `notesSlideToXml` emits a minimal `<p:notes>` shell carrying the speaker
 * notes text in a body placeholder shape.
 *
 * Namespace URIs mirror those in `build-minimal-pptx.ts` and the real
 * PowerPoint output to ensure the importer can round-trip the file.
 */

import type { Block } from '@wafflebase/docs';
import type { SlideMedia } from '../../model/media.js';
import { flattenElements } from '../../model/group.js';
import { slideTriggers, type Background, type Slide } from '../../model/presentation.js';
import type { Element, TextBody } from '../../model/element.js';
import { buildParagraphCounts, buildUnitCounter } from '../../anim/paragraph-counts.js';
import { fillXml } from './color.js';
import { elementToXml, type ElementXmlCtx } from './group.js';
import { pictureFillXml } from './picture.js';
import { EFFECT_NODE, animationsToTimingXml, transitionToXml } from './animation.js';
import { textBodyToXml } from './text.js';
import { escapeXmlAttr } from './xml.js';
import { DEFAULT_CLR_MAP_ATTRS } from './master.js';

// ---------------------------------------------------------------------------
// Namespace declarations (matching build-minimal-pptx.ts and real PPTX output)
// ---------------------------------------------------------------------------

const SLIDE_XMLNS =
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"' +
  ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"' +
  ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

// ---------------------------------------------------------------------------
// spTree root boilerplate
// ---------------------------------------------------------------------------

/**
 * The spTree's own NV group + grpSpPr. These are always id=1 with an
 * empty transform (PowerPoint convention for the slide-level group).
 */
const SPTREE_ROOT =
  `<p:nvGrpSpPr>` +
  `<p:cNvPr id="1" name=""/>` +
  `<p:cNvGrpSpPr/>` +
  `<p:nvPr/>` +
  `</p:nvGrpSpPr>` +
  `<p:grpSpPr>` +
  `<a:xfrm>` +
  `<a:off x="0" y="0"/>` +
  `<a:ext cx="0" cy="0"/>` +
  `<a:chOff x="0" y="0"/>` +
  `<a:chExt cx="0" cy="0"/>` +
  `</a:xfrm>` +
  `</p:grpSpPr>`;

// ---------------------------------------------------------------------------
// Background serialization
// ---------------------------------------------------------------------------

/**
 * Serialize the background of a slide, layout or master to a `<p:bg>`; empty
 * when it has neither a fill nor a picture, so that the part inherits.
 *
 * `<p:bgPr>` holds one fill, so a picture stands without the color under it.
 * Where that would show, `liftBackgroundPicture` has moved the picture out of
 * a slide's background. Without its media (`ctx` knows no relationship for it)
 * the color is written instead.
 */
export function backgroundToXml(bg: Partial<Background> | undefined, ctx: ElementXmlCtx | undefined): string {
  const image = bg?.image;
  const media = image && ctx?.resolvePicture?.(image.src);
  const body = image && media ? pictureFillXml(image, media, ctx?.resolvePicture) : bg?.fill ? fillXml(bg.fill) : '';
  return body && `<p:bg><p:bgPr>${body}</p:bgPr></p:bg>`;
}

// ---------------------------------------------------------------------------
// cNvPr id renumbering
// ---------------------------------------------------------------------------

/**
 * Post-process the raw spTree body (all element XML concatenated) to assign
 * unique numeric ids to every `<p:cNvPr id="0" name="...">` occurrence.
 *
 * Rules:
 * - The spTree root itself occupies id=1 (in SPTREE_ROOT above).
 * - Element cNvPr ids start at 2 and increment in document order.
 * - `name` is the model element id; we capture it for the spidMap.
 * - `<p:cTn id="0">` elements inside timing XML use a SEPARATE counter and
 *   are NOT matched here (cTn has no `name` attribute).
 *
 * Then every `<a:stCxn>` / `<a:endCxn>`, which names its shape by element id,
 * gets that shape's number; one whose shape was not written is dropped.
 *
 * Returns the renumbered spTree body and the name→id map.
 */
/** Ends the name of what `<mc:Fallback>` has in place of an element. */
export const FALLBACK_NAME = '-fallback';

function renumberCNvPrIds(body: string, names: ReadonlyMap<string, string>): { renumbered: string; spidMap: Map<string, number> } {
  const spidMap = new Map<string, number>();
  let counter = 1; // spTree root is 1; elements start at 2

  const renumbered = body.replace(
    /<p:cNvPr id="0" name="([^"]*)"/g,
    (_match, name: string) => {
      // What stands for a shape in older readers is that shape to animations.
      const own = name.endsWith(FALLBACK_NAME) ? spidMap.get(name.slice(0, -FALLBACK_NAME.length)) : undefined;
      if (own !== undefined) return `<p:cNvPr id="${own}" name="${name}"`;
      counter += 1;
      spidMap.set(name, counter);
      return `<p:cNvPr id="${counter}" name="${escapeXmlAttr(names.get(name) ?? '') || name}"`;
    },
  );

  const glued = renumbered.replace(
    /<a:(stCxn|endCxn) id="([^"]*)" idx="(\d+)"\/>/g,
    (_match, tag: string, name: string, idx: string) =>
      spidMap.has(name) ? `<a:${tag} id="${spidMap.get(name)}" idx="${idx}"/>` : '',
  );
  return { renumbered: glued, spidMap };
}

// ---------------------------------------------------------------------------
// cTn id renumbering (timing-local id space)
// ---------------------------------------------------------------------------

/**
 * Renumber all `<p:cTn id="0"` occurrences in a timing XML string.
 *
 * These ids are in a separate id-space from cNvPr ids and only need to be
 * unique within the timing block (the importer does not join them to cNvPr).
 * What names an effect's own node (`EFFECT_NODE`) stands below that effect, the
 * last one before it that has a preset.
 */
function renumberCTnIds(timingXml: string): string {
  let counter = 0;
  let effect = 0;
  return timingXml.replace(/<p:cTn id="0"( presetID=)?|<p:tn val="0"\/>/g, (match, preset: string | undefined) => {
    if (match === EFFECT_NODE) return `<p:tn val="${effect}"/>`;
    counter += 1;
    if (preset) effect = counter;
    return `<p:cTn id="${counter}"${preset ?? ''}`;
  });
}

// ---------------------------------------------------------------------------
// Main slide serializer
// ---------------------------------------------------------------------------

/** Shapes whose names start with `!!` and are the same are one object to Morph. */
const morphName = (key: string): string => (key.startsWith('!!') ? key : `!!${key}`);

/** A `<p:spTree>` with no shapes. */
export const EMPTY_SP_TREE = `<p:spTree>${SPTREE_ROOT}</p:spTree>`;

/**
 * A `<p:spTree>` holding `elements`, with the element id → shape id map
 * animations target. Shared by slides, layouts and masters.
 */
export function spTreeXml(
  elements: readonly Element[],
  ctx: ElementXmlCtx,
): { xml: string; spidMap: Map<string, number> } {
  // Every serializer writes `cNvPr id="0"`; number them here.
  const { renumbered, spidMap } = renumberCNvPrIds(
    elements.map((el) => elementToXml(el, ctx)).join(''),
    new Map(flattenElements(elements).flatMap((el) => (typeof el.morphKey === 'string' ? [[escapeXmlAttr(el.id), morphName(el.morphKey)]] : []))),
  );
  return { xml: `<p:spTree>${SPTREE_ROOT}${renumbered}</p:spTree>`, spidMap };
}

function mediaOf(slide: Slide, ctx: ElementXmlCtx): Map<string, SlideMedia> {
  const out = new Map<string, SlideMedia>();
  for (const el of flattenElements(slide.elements)) {
    const written = el.type === 'image' ? ctx.resolveMediaRIds?.(el) : null;
    if (written) out.set(el.id, written.media);
  }
  return out;
}

/**
 * Serialize a `Slide` to a complete OOXML `<p:sld>` XML string.
 *
 * The XML is self-contained and can be stored directly as a `.xml` part
 * inside a `.pptx` archive. The caller is responsible for adding the
 * appropriate `<Relationship>` entries in the slide's `.rels` file.
 */
export function slideToXml(slide: Slide, ctx: ElementXmlCtx): string {
  return slideWithIds(slide, ctx).xml;
}

/** {@link slideToXml}, with the number of the shape written for each element. */
export function slideWithIds(slide: Slide, ctx: ElementXmlCtx): { xml: string; spidMap: ReadonlyMap<string, number> } {
  // 1. Serialize all elements.
  const { xml: spTree, spidMap } = spTreeXml(slide.elements, ctx);

  // 2. Serialize timing; renumber the cTn ids inside it.
  const rawTiming = animationsToTimingXml(
    slide.animations ?? [],
    spidMap,
    buildParagraphCounts(slide),
    { unitCounter: buildUnitCounter(slide), triggers: slideTriggers(slide), media: mediaOf(slide, ctx), soundRId: ctx.resolveHyperlinkRId.sound },
  );
  const timing = rawTiming ? renumberCTnIds(rawTiming) : '';

  // 3. Transition.
  const transition = slide.transition ? transitionToXml(slide.transition, ctx.resolveHyperlinkRId.sound) : '';

  // 4. Background.
  const bg = backgroundToXml(slide.background, ctx);

  // 5. Assemble.
  const cSld =
    `<p:cSld>` +
    bg +
    spTree +
    `</p:cSld>`;

  const xml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<p:sld ${SLIDE_XMLNS}${slide.hideMasterShapes ? ' showMasterSp="0"' : ''}${slide.hidden ? ' show="0"' : ''}>` +
    cSld +
    transition +
    timing +
    `</p:sld>`;
  return { xml, spidMap };
}

// ---------------------------------------------------------------------------
// Notes slide serializer
// ---------------------------------------------------------------------------

/**
 * Serialize speaker notes to a `<p:notes>` XML string.
 *
 * The importer looks for a `<p:ph type="body">` shape in the notes spTree.
 * We emit a minimal shape carrying that placeholder type so a round-trip
 * re-import can find the notes text.
 *
 * Notes XML namespaces mirror the slide XML (same namespace URIs).
 */
export function notesSlideToXml(notes: Block[]): string {
  const textBody: TextBody = { blocks: notes };
  const txBodyXml = textBodyToXml(textBody, 'p:txBody');

  // Notes body placeholder shape. The placeholder type "body" tells the
  // importer to treat this shape's text as the notes content.
  const bodyShape =
    `<p:sp>` +
    `<p:nvSpPr>` +
    `<p:cNvPr id="2" name="Notes Placeholder 1"/>` +
    `<p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>` +
    `<p:nvPr><p:ph type="body" idx="1"/></p:nvPr>` +
    `</p:nvSpPr>` +
    `<p:spPr/>` +
    txBodyXml +
    `</p:sp>`;

  const spTree =
    `<p:spTree>` +
    `<p:nvGrpSpPr>` +
    `<p:cNvPr id="1" name=""/>` +
    `<p:cNvGrpSpPr/>` +
    `<p:nvPr/>` +
    `</p:nvGrpSpPr>` +
    `<p:grpSpPr>` +
    `<a:xfrm>` +
    `<a:off x="0" y="0"/>` +
    `<a:ext cx="0" cy="0"/>` +
    `<a:chOff x="0" y="0"/>` +
    `<a:chExt cx="0" cy="0"/>` +
    `</a:xfrm>` +
    `</p:grpSpPr>` +
    bodyShape +
    `</p:spTree>`;

  const cSld = `<p:cSld>${spTree}</p:cSld>`;

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<p:notes ${SLIDE_XMLNS}>` +
    cSld +
    `</p:notes>`
  );
}

/**
 * The master every notes slide needs: a picture of the slide above the notes,
 * on A4 as `<p:notesSz>` says.
 */
export function notesMasterToXml(): string {
  const placeholder = (id: number, name: string, type: string, box: string, body: string): string =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>` +
    `<p:nvPr>${type}</p:nvPr></p:nvSpPr><p:spPr><a:xfrm>${box}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>${body}</p:sp>`;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<p:notesMaster ${SLIDE_XMLNS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>` +
    `<p:spTree>${SPTREE_ROOT}` +
    placeholder(2, 'Slide Image Placeholder 1', '<p:ph type="sldImg" idx="2"/>',
      '<a:off x="685800" y="1143000"/><a:ext cx="5486400" cy="3086100"/>', '') +
    placeholder(3, 'Notes Placeholder 2', '<p:ph type="body" sz="quarter" idx="1"/>',
      '<a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/>',
      '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody>') +
    `</p:spTree></p:cSld><p:clrMap ${DEFAULT_CLR_MAP_ATTRS}/>` +
    `<p:notesStyle><a:lvl1pPr algn="l"><a:defRPr sz="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill>` +
    `<a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>`
  );
}
