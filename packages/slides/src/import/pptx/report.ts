import { getLocale, type Locale } from '@wafflebase/core/i18n';
import { pptxImportMessages, type ImportNoticeKind } from './messages';

export type { ImportNoticeKind } from './messages';

/** One non-zero `ImportReport` counter, as {@link ImportReport.notices} lists it. */
export interface ImportNotice {
  kind: ImportNoticeKind;
  count: number;
}

/** Counters reported to the user, in the order the summary lists them. */
const NOTICE_KINDS: readonly ImportNoticeKind[] = [
  'groupsFlattened',
  'textBoxesPreScaled',
  'textColumnsReversed',
  'unknownShapes',
  'unknownLayoutTypes',
  'skippedImages',
  'svgFallbacks',
  'skippedFonts',
  'paintsApproximated',
  'themePicturesApproximated',
  'transitionsApproximated',
  'importedCharts',
  'unsupportedCharts',
  'animationPresetsUnmapped',
  'animationTargetsMissing',
  'animationTriggersDropped',
  'animationMediaDropped',
];

/**
 * Counts surfaced to the user after a best-effort import. The upload panel
 * checks `hasNotices()` and shows `summary()` in the UI language; the CLI
 * prints the raw counters.
 *
 * Fields are mutable — parsers bump counters as they encounter lossy
 * paths. Anything fully supported is *not* counted (a clean import
 * produces zeros).
 */
export class ImportReport {
  groupsFlattened = 0;
  textBoxesPreScaled = 0;
  /** Vertical text whose columns start at the left, which we start at the right. */
  textColumnsReversed = 0;
  unknownShapes = 0;
  unknownLayoutTypes = 0;
  skippedImages = 0;
  /** SVG pictures shown as the deck's own, less sharp, PNG because they could not be rasterized. */
  svgFallbacks = 0;
  /** Embedded fonts the deck uses that were unusable, not permitted, or not stored. */
  skippedFonts = 0;
  /** Paints drawn as something simpler: an unknown pattern, `path="shape"`. */
  paintsApproximated = 0;
  /** Theme picture fills shown as a color, or stretched where the theme tiles or recolors them. */
  themePicturesApproximated = 0;
  transitionsApproximated = 0;

  /** Charts imported as native ChartElement. */
  importedCharts = 0;
  /**
   * Graphic frames that became a grey placeholder box: an unsupported
   * chart plot family (doughnut/scatter/…), a chart part that failed to
   * load/parse, or a non-chart non-table frame (2014 `chartex`, diagram/
   * SmartArt, OLE). Named `unsupportedCharts` for continuity — the
   * user-facing summary says "unsupported chart/graphic".
   */
  unsupportedCharts = 0;

  // Note: `tablesFlattened`, `tableMergesIgnored`, and
  // `tableBordersApproximated` were retired alongside the structured
  // TableElement importer (P2 of slides-tables). Tables now round-trip
  // as a full structured element: there is no lossy path to count.

  // Object animation counters (populated by parseTiming).
  /** Animation presets with no known mapping — preserved as pptxPreset for round-trip. */
  animationPresetsUnmapped = 0;
  /** Effect targets whose spid could not be resolved to an element id — skipped. */
  animationTargetsMissing = 0;
  /** <p:seq nodeType="interactiveSeq"> trigger sequences — dropped entirely. */
  animationTriggersDropped = 0;
  /** <p:audio>/<p:video> media time-nodes — dropped entirely. */
  animationMediaDropped = 0;

  /**
   * The non-zero counters worth telling the user about, in display order:
   * lossy fallbacks plus natively imported charts. Empty after a clean
   * import. Callers branch on this rather than on the summary's wording,
   * which follows the UI language.
   */
  notices(): ImportNotice[] {
    return NOTICE_KINDS.filter((kind) => this[kind] > 0).map((kind) => ({
      kind,
      count: this[kind],
    }));
  }

  /** True when {@link notices} has anything to report. */
  hasNotices(): boolean {
    return NOTICE_KINDS.some((kind) => this[kind] > 0);
  }

  /** One sentence describing {@link notices}, in `locale` (the UI one by default). */
  summary(locale: Locale = getLocale()): string {
    const t = pptxImportMessages.in(locale);
    const notices = this.notices();
    if (notices.length === 0) return t.clean;
    return t.summary(notices.map(({ kind, count }) => t.notices[kind](count)));
  }
}
