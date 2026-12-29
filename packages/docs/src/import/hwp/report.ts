import { getLocale, type Locale } from '@wafflebase/core/i18n';
import { hwpImportMessages } from './report-messages.js';

/**
 * Counts of lossy conversions during a Hangul import, surfaced to the user
 * after a best-effort import (pattern: slides `ImportReport`). Readers and
 * the mapper bump counters as they hit a lossy path; a clean import leaves
 * every counter at zero.
 *
 * Fields are mutable on purpose. Do not rename a counter without updating
 * `NOTICE_KINDS` and the messages.
 */
export type HwpNoticeKind =
  | 'equations'
  | 'footnotes'
  | 'endnotes'
  | 'shapes'
  | 'textBoxesFlattened'
  | 'floatingObjectsInlined'
  | 'oleObjects'
  | 'charts'
  | 'unsupportedImages'
  | 'imagesSkipped'
  | 'nestedTablesFlattened'
  | 'cellCenterLinesDropped'
  | 'sectionsMerged'
  | 'multiColumnFlattened'
  | 'fieldsDropped'
  | 'unknownControls'
  | 'evenOddHeaderFooterDropped'
  | 'sectionHeaderFooterDropped'
  | 'masterPagesDropped'
  | 'pageMasterPagesDropped'
  | 'distributionDecrypted';

export const NOTICE_KINDS: readonly HwpNoticeKind[] = [
  'equations',
  'footnotes',
  'endnotes',
  'shapes',
  'textBoxesFlattened',
  'floatingObjectsInlined',
  'oleObjects',
  'charts',
  'unsupportedImages',
  'imagesSkipped',
  'nestedTablesFlattened',
  'cellCenterLinesDropped',
  'sectionsMerged',
  'multiColumnFlattened',
  'fieldsDropped',
  'unknownControls',
  'evenOddHeaderFooterDropped',
  'sectionHeaderFooterDropped',
  'masterPagesDropped',
  'pageMasterPagesDropped',
  'distributionDecrypted',
];

export interface HwpNotice {
  kind: HwpNoticeKind;
  count: number;
}

export class HwpImportReport {
  /** Equations imported as a text/image placeholder. */
  equations = 0;
  /** Footnotes / endnotes appended as text (no native note support). */
  footnotes = 0;
  endnotes = 0;
  /** Drawing objects (lines, rectangles, polygons…) dropped. */
  shapes = 0;
  /** Text boxes whose text was flattened into the body. */
  textBoxesFlattened = 0;
  /** Floating (non 글자처럼) tables/pictures placed inline at their anchor. */
  floatingObjectsInlined = 0;
  /** Embedded OLE objects dropped. */
  oleObjects = 0;
  /** Charts dropped. */
  charts = 0;
  /** Images in a format we cannot display (WMF/EMF/EPS/TIFF…), replaced by nothing. */
  unsupportedImages = 0;
  /** Images that failed to load/upload or were linked externally. */
  imagesSkipped = 0;
  /** Tables nested past the editor's depth cap, flattened to text. */
  nestedTablesFlattened = 0;
  /** Table cells whose center line (중심선) was dropped; diagonals are kept. */
  cellCenterLinesDropped = 0;
  /** Extra sections whose page setup was ignored (first section wins). */
  sectionsMerged = 0;
  /** Multi-column sections laid out as a single column. */
  multiColumnFlattened = 0;
  /** Fields (other than hyperlinks/page numbers) reduced to their text. */
  fieldsDropped = 0;
  /** Controls no reader understands (memo, form, bookmark…) that carried content. */
  unknownControls = 0;
  /**
   * Even/odd-page headers/footers dropped in favour of the kept one (one per
   * page kind; a control replaced by a later one of its kind is not lost).
   */
  evenOddHeaderFooterDropped = 0;
  /**
   * Headers/footers of later sections that differ from the first section's
   * (the document has one header and one footer; the first section's win).
   */
  sectionHeaderFooterDropped = 0;
  /**
   * Master pages (바탕쪽) with content that were dropped. One whose text
   * stands in for an empty header is not counted.
   */
  masterPagesDropped = 0;
  /**
   * Master pages bound to particular pages (the last page, page N) with
   * content: the model has one header for all pages, so they are dropped.
   */
  pageMasterPagesDropped = 0;
  /** Distribution (배포용) document whose body was decrypted (informational). */
  distributionDecrypted = 0;

  /** Non-zero counters in display order. */
  notices(): HwpNotice[] {
    return NOTICE_KINDS.filter((kind) => this[kind] > 0).map((kind) => ({
      kind,
      count: this[kind],
    }));
  }

  hasNotices(): boolean {
    return NOTICE_KINDS.some((kind) => kind !== 'distributionDecrypted' && this[kind] > 0);
  }

  /** One sentence describing {@link notices}, in `locale` (the UI one by default). */
  summary(locale: Locale = getLocale()): string {
    const t = hwpImportMessages.in(locale);
    const notices = this.notices();
    if (notices.length === 0) return t.clean;
    return t.summary(notices.map(({ kind, count }) => t.notices[kind](count)));
  }
}
