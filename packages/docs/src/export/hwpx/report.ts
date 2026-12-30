import { getLocale, type Locale } from '@wafflebase/core/i18n';
import { hwpxExportMessages } from './report-messages.js';

/** What an export to HWPX could not write, or wrote differently. */
export const HWPX_NOTICE_KINDS = [
  'imagesSkipped',
  'unsupportedImages',
  'imageRotations',
  'firstPageRegions',
  'pageMarginChanges',
  'linksDropped',
  'textEffects',
  'listMarkers',
  'tableRowRules',
] as const;
export type HwpxNoticeKind = (typeof HWPX_NOTICE_KINDS)[number];

export interface HwpxNotice {
  kind: HwpxNoticeKind;
  count: number;
}

/**
 * Counts of what did not survive an HWPX export, for the caller to tell the
 * user (pattern: `HwpImportReport`). A clean export leaves every counter at
 * zero.
 */
export class HwpxExportReport {
  /** Images that could not be fetched; only with an `onImageError`. */
  imagesSkipped = 0;
  /** Images in a format Hangul does not open (WebP, AVIF, SVG…). */
  unsupportedImages = 0;
  /** Rotated images, written upright. */
  imageRotations = 0;
  /** Headers and footers with content that only the first page shows. */
  firstPageRegions = 0;
  /** Places where the page margins change without a page break. */
  pageMarginChanges = 0;
  /** Links whose target is not a web, mail or phone address; the text stays. */
  linksDropped = 0;
  /** Runs with capitals, heavy underlines or effects Hangul has no setting for. */
  textEffects = 0;
  /** List items whose number format or bullet had to be replaced. */
  listMarkers = 0;
  /** Tables whose rows differ in page breaking, or have an exact height. */
  tableRowRules = 0;

  /** Non-zero counters in display order. */
  notices(): HwpxNotice[] {
    return HWPX_NOTICE_KINDS.filter((kind) => this[kind] > 0).map((kind) => ({
      kind,
      count: this[kind],
    }));
  }

  hasNotices(): boolean {
    return HWPX_NOTICE_KINDS.some((kind) => this[kind] > 0);
  }

  /** One sentence describing {@link notices}, in `locale` (the UI one by default). */
  summary(locale: Locale = getLocale()): string {
    const t = hwpxExportMessages.in(locale);
    const notices = this.notices();
    if (notices.length === 0) return t.clean;
    return t.summary(notices.map(({ kind, count }) => t.notices[kind](count)));
  }
}
