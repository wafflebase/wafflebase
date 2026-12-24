/**
 * PPTX presentation.xml serializer.
 *
 * `presentationToXml` emits a `<p:presentation>` element with the slide size,
 * slide master id list, and slide id list. Namespace URIs mirror those in
 * `build-minimal-pptx.ts` and the real PowerPoint output so the importer can
 * parse the file cleanly.
 */

import type { SlidesDocument } from '../../model/presentation.js';
import { deckSlideHeight } from '../../model/presentation.js';
import { normalizeCustomShows } from '../../model/links.js';
import { sectionsExtXml } from './sections.js';
import { pxToEmuY } from './units.js';
import { attr } from './xml.js';

/** Fixed page width — the logical 1920-px canvas maps to 13.333". */
const SLIDE_CX = 12_192_000;
/** 16:9 and 4:3 heights, used to pick the `type` hint attribute. */
const CY_16_9 = 6_858_000;
const CY_4_3 = 9_144_000;

/** PowerPoint `type` hint for a `<p:sldSz>` height, or '' (custom). */
function slideSizeType(cy: number): string {
  if (cy === CY_16_9) return ' type="screen16x9"';
  if (cy === CY_4_3) return ' type="screen4x3"';
  return '';
}

/** First slide id (PowerPoint convention; stays fixed for all slides). */
export const FIRST_SLIDE_ID = 256;

/**
 * Serialize a `SlidesDocument` metadata into a complete `<p:presentation>`
 * XML string.
 *
 * @param deck - The slides document. Used for the per-deck slide size
 *   (`meta.slideHeight`); rels are provided separately via the rId params.
 * @param slideRIds - Ordered list of relationship IDs for each slide (rId1,
 *   rId2, …) as emitted by the orchestrator's `addRel` calls on
 *   `ppt/presentation.xml`.
 * @param masters - Id and relationship ID of each slide master, the deck's
 *   own first.
 * @param embeddedFontLst - `<p:embeddedFontLst>` XML, or '' without fonts.
 */
export function presentationToXml(
  deck: SlidesDocument,
  slideRIds: string[],
  masters: ReadonlyArray<{ id: number; rId: string }>,
  embeddedFontLst = '',
  notesMasterRId?: string,
): string {
  const masterIdLst =
    `<p:sldMasterIdLst>` +
    masters.map((m) => `<p:sldMasterId id="${m.id}" r:id="${m.rId}"/>`).join('') +
    `</p:sldMasterIdLst>`;

  const sldIdEntries = slideRIds
    .map((rId, i) => `<p:sldId id="${FIRST_SLIDE_ID + i}" r:id="${rId}"/>`)
    .join('');
  const sldIdLst = `<p:sldIdLst>${sldIdEntries}</p:sldIdLst>`;

  // Per-deck height: the logical slide height maps isotropically to EMU
  // (same 6350 EMU/px factor as width), so a 4:3 deck exports at 10" tall
  // with a matching `type` hint rather than a forced 16:9 7.5".
  const slideCy = pxToEmuY(deckSlideHeight(deck.meta));
  const sldSz = `<p:sldSz cx="${SLIDE_CX}" cy="${slideCy}"${slideSizeType(slideCy)}/>`;

  // Notes size (standard A4-portrait proportions matching PowerPoint default).
  const notesSz = `<p:notesSz cx="6858000" cy="9144000"/>`;

  const ext = sectionsExtXml(deck, (i) => FIRST_SLIDE_ID + i);

  const first = deck.meta.firstSlideNumber;
  const firstSlideNum =
    Number.isInteger(first) && first !== 1 ? ` firstSlideNum="${Math.min(9999, Math.max(0, first!))}"` : '';

  const rIdOf = new Map(deck.slides.map((s, i) => [s.id, slideRIds[i]]));
  const shows = normalizeCustomShows(deck.meta.customShows).map(({ name, slideIds }, i) => {
    const slides = slideIds.flatMap((id) => (rIdOf.has(id) ? [`<p:sld r:id="${rIdOf.get(id)}"/>`] : []));
    return `<p:custShow${attr('name', name)} id="${i}"><p:sldLst>${slides.join('')}</p:sldLst></p:custShow>`;
  });
  const custShowLst = shows.length > 0 ? `<p:custShowLst>${shows.join('')}</p:custShowLst>` : '';

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<p:presentation` +
    ` xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"` +
    ` xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"` +
    ` xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"` +
    firstSlideNum +
    (embeddedFontLst && ` embedTrueTypeFonts="1"`) +
    `>` +
    masterIdLst +
    (notesMasterRId ? `<p:notesMasterIdLst><p:notesMasterId r:id="${notesMasterRId}"/></p:notesMasterIdLst>` : '') +
    sldIdLst +
    sldSz +
    notesSz +
    embeddedFontLst +
    custShowLst +
    (ext && `<p:extLst>${ext}</p:extLst>`) +
    `</p:presentation>`
  );
}
