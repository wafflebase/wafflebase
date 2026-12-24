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
  'unknownShapes',
  'unknownLayoutTypes',
  'skippedImages',
  'svgFallbacks',
  'skippedFonts',
  'paintsApproximated',
  'picturesApproximated',
  'textApproximated',
  'linksDropped',
  'effectsApproximated',
  'transitionsApproximated',
  'importedCharts',
  'chartsSimplified',
  'unsupportedCharts',
  'smartArtPlaceholders',
  'smartArtApproximated',
  'objectsAsPictures',
  'hiddenObjectsSkipped',
  'metafilesApproximated',
  'pictureEffectsDropped',
  'animationPresetsUnmapped',
  'animationsApproximated',
  'animationTargetsMissing',
  'animationTriggersDropped',
  'animationMediaDropped',
  'commentsDropped',
  'commentExtrasDropped',
  'commentAnchorsWidened',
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
  unknownShapes = 0;
  unknownLayoutTypes = 0;
  skippedImages = 0;
  /** SVG pictures shown as the deck's own, less sharp, PNG because they could not be rasterized. */
  svgFallbacks = 0;
  /** Embedded fonts the deck uses that were unusable, not permitted, or not stored. */
  skippedFonts = 0;
  /** Paints drawn as something simpler: a pattern that is none of the presets. */
  paintsApproximated = 0;
  /** Tiled pictures stretched because their size could not be read. */
  picturesApproximated = 0;
  /**
   * Text formatting drawn as something simpler or left out: a wireframe, `flatTx`, a dash
   * of its own on an underline, a blur or fill overlay, an unknown WordArt warp,
   * a symbol-font character Unicode lacks.
   */
  textApproximated = 0;
  /** Links to something we cannot follow, or on something that cannot have one. */
  linksDropped = 0;
  /**
   * Elements with an effect left out or simplified: a 3-D backdrop, wireframes
   * of lines and table cells, perspective preset shadows, a blur or fill overlay.
   */
  effectsApproximated = 0;
  /** Transitions played as something near: see `approximate` in `transition-effects.ts`. */
  transitionsApproximated = 0;

  /** Charts imported as native ChartElement. */
  importedCharts = 0;
  /**
   * Those of them drawn without some detail: so many points that depth or a
   * surface is reduced, a third axis group, an unreadable drawing over it.
   */
  chartsSimplified = 0;
  /**
   * Graphic frames that became a grey placeholder box, or the picture the file
   * has for them: a chart we do not draw (a region map), a chart part that
   * failed to load/parse, or a frame of another kind (an embedded object
   * without a preview picture). Named `unsupportedCharts` for continuity — the
   * user-facing summary says "unsupported chart/graphic".
   */
  unsupportedCharts = 0;
  /** SmartArt with neither its saved shapes nor rules we can lay it out by — a grey box. */
  smartArtPlaceholders = 0;
  /** SmartArt we laid out by its rules, with text sizes that are estimates or a connector made simpler. */
  smartArtApproximated = 0;
  /**
   * Objects kept as their picture only: ink, 3-D models, and embedded files
   * (Excel, …) that are linked, too large, or of a kind we do not pass on.
   */
  objectsAsPictures = 0;
  /** Objects hidden in the Selection Pane, which are left out. */
  hiddenObjectsSkipped = 0;
  /** EMF and WMF pictures with parts we could not draw. */
  metafilesApproximated = 0;
  /**
   * Pictures with a `<a:tint>`, an `<a:alphaMod>` by several effects, or an
   * overlay that cannot be painted there, which are not applied.
   */
  pictureEffectsDropped = 0;

  // Note: `tablesFlattened`, `tableMergesIgnored`, and
  // `tableBordersApproximated` were retired alongside the structured
  // TableElement importer (P2 of slides-tables). Tables now round-trip
  // as a full structured element: there is no lossy path to count.

  // Object animation counters (populated by parseTiming).
  /** Animation presets with no known mapping — preserved as pptxPreset for round-trip. */
  animationPresetsUnmapped = 0;
  /** Animations played as something near: a preset or a setting the engine has none for. */
  animationsApproximated = 0;
  /** Effect targets whose spid could not be resolved to an element id — skipped. */
  animationTargetsMissing = 0;
  /** Trigger sequences whose object is not on the slide, or beyond the cap. */
  animationTriggersDropped = 0;
  /**
   * Videos and sounds that do not play: linked from outside the file, of a
   * type browsers cannot play, or not stored, and so for the sounds of
   * transitions, links and effects; and effects that run an embedded object.
   */
  animationMediaDropped = 0;

  /** Review comments, replies included, that have no text or could not be read. */
  commentsDropped = 0;
  /** Comments kept without their reactions or the task made of them. */
  commentExtrasDropped = 0;
  /** Comments put on the shape instead of its text, or on the slide instead of the shape. */
  commentAnchorsWidened = 0;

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

  /** Every counter {@link notices} can list, zeros included. */
  counters(): Record<ImportNoticeKind, number> {
    return Object.fromEntries(NOTICE_KINDS.map((kind) => [kind, this[kind]])) as Record<ImportNoticeKind, number>;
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
