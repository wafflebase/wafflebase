import type { SlidesDocument, Layout, Slide } from '../../model/presentation';
import { SLIDE_WIDTH, SLIDE_HEIGHT } from '../../model/presentation';
import type { Master } from '../../model/master';
import { BUILT_IN_LAYOUTS, scaleLayoutsToHeight } from '../../model/layout';
import { BUILT_IN_THEMES } from '../../themes';
import type { Theme } from '../../model/theme';
import { flattenElements } from '../../model/group';
import { isMorph } from '../../anim/transition-effects';
import { emuScale, deckLogicalHeight, DEFAULT_WIDESCREEN_EMU, EMU_PER_INCH } from './geometry';
import type { ImageParseContext } from './image';
import { parseSlide, type LayoutPathToInfo } from './slide';
import { parseTableStyleList } from './table-style';
import { unzipPptx } from './unzip';
import { ImportReport } from './report';
import { parseRels, relsPathFor, resolveRelsTarget } from './rels';
import { parseCustomShows } from './custom-shows';
import { parseThemePart, type ThemePart } from './theme';
import { pptxFallbackMaster } from './master';
import { loadMasterAndLayouts, type LoadedMaster } from './master-layouts';
import { attr, attrInt, children, descendant, parseXml, NS } from './xml';
import { importSections } from './sections';
import { importCommentAuthors } from './comments';
import type { SlideCommentThread } from '../../model/comments';
import { importEmbeddedFonts, type UploadFont } from './embedded-fonts';
import { collectFontFamilies } from '../../model/font-usage';
import { EXT_TO_MIME, type RasterizeSvg } from './media';

/** Points per inch — the typographic constant `pt = 1/72 in`. */
const POINTS_PER_INCH = 72;
/** Longer than any name PowerPoint lets one type. */
const MAX_MORPH_KEY = 255;

export type { RasterizeSvg, RasterizeSvgRequest } from './media';

export type UploadImage = (bytes: Uint8Array, mime: string) => Promise<string>;

export type { UploadFont } from './embedded-fonts';

/** Stores a video or a sound file and returns its `/media/<id>` path. */
export type UploadMedia = (bytes: Uint8Array, mime: string) => Promise<string>;

export interface ImportPptxOptions {
  /**
   * Called once per media part the deck shows, however many pictures use
   * it. Returns the URL to store on the resulting `ImageElement`s. The caller is responsible for
   * routing to the workspace's `/images` endpoint.
   *
   * Required for decks with images. Omitted for fixtures / dry runs.
   */
  uploadImage?: UploadImage;
  /**
   * Called once per embedded video or sound file a picture stands for. Without
   * it, or when it fails, the picture stays and the medium is counted.
   */
  uploadMedia?: UploadMedia;
  /**
   * Called once per embedded font file the deck uses. Returns the URL to
   * store on `meta.fonts`. Without it, or when it fails, the font is
   * reported as skipped and the import carries on.
   */
  uploadFont?: UploadFont;
  /**
   * Turns an SVG picture into a bitmap to upload in place of the deck's own
   * PNG fallback, which can be far too small. Without it the fallback is
   * used and counted.
   */
  rasterizeSvg?: RasterizeSvg;
  /**
   * Called once with `(0, total)` right after the archive is unzipped,
   * then once after every image upload attempt with the running
   * `(done, total)`. `total` is the count of image files under
   * `ppt/media/` — a pragmatic denominator that matches the upload
   * count for virtually all decks. Drives the import progress toast.
   */
  onProgress?: (done: number, total: number) => void;
}

export interface ImportPptxResult {
  document: SlidesDocument;
  /**
   * The review comments of the deck. A document does not hold its comments:
   * the caller stores them beside it. Their authors are names from the file,
   * linked to no account.
   */
  comments: SlideCommentThread[];
  report: ImportReport;
}

/** EMU dimensions of the source deck — captured for the geometry scale. */
export interface SourceSlideSize {
  cx: number;
  cy: number;
}

/**
 * Best-effort import of a `.pptx` archive into a `SlidesDocument`.
 *
 * Task 2 wires in theme / master / layout. Slides + element parsing
 * land in Task 3; the document returns with an empty `slides[]` until
 * then.
 *
 * Node consumers must polyfill `DOMParser` before calling this. The
 * CLI's `dom-polyfill.ts` already does so for the docs importer.
 */
export async function importPptx(
  buffer: ArrayBuffer,
  opts: ImportPptxOptions = {},
): Promise<ImportPptxResult> {
  const archive = await unzipPptx(buffer);
  const report = new ImportReport();

  // Wrap the host uploader so the importer can report progress without
  // threading a counter through every parse context. `total` is the
  // image-media count (a pragmatic denominator); `done` bumps in a
  // `finally` so a soft-failed upload still advances the bar.
  let upload = opts.uploadImage;
  if (opts.onProgress) {
    const emit = opts.onProgress;
    const total = archive
      .list('ppt/media/')
      .filter((p) => (p.split('.').pop()?.toLowerCase() ?? '') in EXT_TO_MIME)
      .length;
    emit(0, total);
    if (opts.uploadImage) {
      const inner = opts.uploadImage;
      let done = 0;
      upload = async (bytes: Uint8Array, mime: string): Promise<string> => {
        try {
          return await inner(bytes, mime);
        } finally {
          done += 1;
          // Two rasters of one SVG can outnumber the parts counted above.
          emit(Math.min(done, total), total);
        }
      };
    }
  }

  const presentationXml = await archive.readText('ppt/presentation.xml');
  if (!presentationXml) {
    throw new Error('Invalid .pptx: missing ppt/presentation.xml');
  }
  const presentation = parseXml(presentationXml);

  const slideSizeEmu = readSlideSize(presentation);
  const scale = emuScale(slideSizeEmu);
  // Per-deck logical height (width fixed at 1920). Drives both the layout
  // placeholder rescale below and `meta.slideHeight` further down.
  const logicalHeight = deckLogicalHeight(slideSizeEmu);

  // Resolve presentation.xml.rels → theme + master + slide targets.
  const presRelsXml = await archive.readText('ppt/_rels/presentation.xml.rels');
  const presRels = presRelsXml ? parseRels(presRelsXml) : new Map();

  const themeTarget = pickRelTarget(presRels, 'theme');

  // A part's own rels resolve its images.
  const partContext = async (partPath: string): Promise<ImageParseContext> => {
    const relsXml = await archive.readText(relsPathFor(partPath));
    return {
      archive,
      slidePartPath: partPath,
      rels: relsXml ? parseRels(relsXml) : new Map(),
      uploadImage: upload,
      uploadMedia: opts.uploadMedia,
      rasterizeSvg: opts.rasterizeSvg,
      scale,
      report,
    };
  };
  const loadTheme = async (path: string): Promise<ThemePart | undefined> => {
    const xml = await archive.readText(path);
    return xml ? parseThemePart(xml, await partContext(path)) : undefined;
  };
  const defaultTheme = themeTarget
    ? await loadTheme(resolveRelsTarget('ppt/presentation.xml', themeTarget))
    : undefined;

  // A deck can carry several slide masters, each owning its own set of
  // layouts (e.g. this deck's slide 1 layout — with its gradient background
  // image — lives under master 1, while another master owns the rest). Load
  // every master in `<p:sldMasterIdLst>` order and merge their layoutMaps so
  // every slide resolves its real layout, and through it its own master and
  // theme. The first master is the primary, the deck's own; another one is
  // stored when a slide uses it.
  const masterTargets = orderedMasterTargets(presentation, presRels);
  const defaultTextStyle = descendant(presentation, 'defaultTextStyle');
  const ownExport =
    (await archive.readText('docProps/app.xml')) === undefined &&
    (await archive.readText('ppt/presProps.xml')) === undefined;
  const loadedMasters: LoadedMaster[] = [];
  const layoutMap: LayoutPathToInfo = new Map();
  // Layouts with decoration, added as slides ask for them.
  const decoratedLayouts: Layout[] = [];
  for (const masterTarget of masterTargets) {
    const loaded = await loadMasterAndLayouts({
      archive,
      masterPath: resolveRelsTarget('ppt/presentation.xml', masterTarget),
      primary: loadedMasters.length === 0,
      loadTheme,
      defaultTheme,
      defaultTextStyle,
      report,
      partContext,
      logicalHeight,
      ownExport,
      decoratedLayouts,
    });
    if (!loaded) continue;
    loadedMasters.push(loaded);
    for (const [path, info] of loaded.layoutMap) layoutMap.set(path, info);
  }

  const primary = loadedMasters.at(0);
  // An OOXML layout collapses onto a built-in one, rescaled to the deck's
  // logical height so its placeholders stay centred on a non-16:9 deck. A
  // layout that decorates its slides is stored as well, after the slides
  // below have said which ones they use.
  //
  // Layout-level `<p:bg>` (e.g. slide 1's gradient background image) is NOT
  // carried on these collapsed layouts: several OOXML layouts map to one
  // built-in id, so a per-id background would be ambiguous. Instead each
  // slide bakes its own layout's background at parse time (see `parseSlide`),
  // keyed on the exact layout part path via `layoutMap`.
  // Slides — resolve in source order from `<p:sldIdLst>`. Each entry's
  // `r:id` points into `presRels` at the slide part path.
  const slidePartPaths = orderedSlidePaths(presentation, presRels);
  const slides: Slide[] = [];
  const morphKeys = new Map<string, string>();
  const customShows = parseCustomShows(presentation, presRels);
  const slideBySldId = new Map<string, Slide>();
  const comments = {
    authors: await importCommentAuthors(archive, presRels),
    threads: [] as SlideCommentThread[],
    now: Date.now(),
  };
  const tableStylesXml = await archive.readText('ppt/tableStyles.xml');
  const tableStyles = tableStylesXml ? parseTableStyleList(tableStylesXml) : undefined;
  const tableStyleImages = tableStyles && (await partContext('ppt/tableStyles.xml'));
  for (const { sldId, path } of slidePartPaths) {
    const slide = await parseSlide({
      archive,
      partPath: path,
      layoutMap,
      uploadImage: upload,
      uploadMedia: opts.uploadMedia,
      customShows,
      morphKeys,
      scale,
      report,
      slideHeight: logicalHeight,
      clrMap: primary?.clrMap ?? new Map(),
      defaultTextStyle,
      theme: primary?.theme ?? defaultTheme,
      rasterizeSvg: opts.rasterizeSvg,
      tableStyles,
      tableStyleImages,
      ownExport,
      comments,
    });
    if (!slide) continue;
    slides.push(slide);
    if (!slideBySldId.has(sldId)) slideBySldId.set(sldId, slide);
  }
  slides.forEach((slide, i) => {
    if (!isMorph(slide.transition) && !isMorph(slides[i + 1]?.transition)) return;
    for (const el of flattenElements(slide.elements)) {
      const key = morphKeys.get(el.id);
      if (key) el.morphKey = key.slice(0, MAX_MORPH_KEY);
    }
  });
  const sections = importSections(presentation, slideBySldId);
  const usedMasters = new Set(slides.map((s) => s.masterId));
  const stored = loadedMasters.filter((m) => m === primary || usedMasters.has(m.master.id));
  const masters: Master[] = stored.length > 0 ? stored.map((m) => m.master) : [pptxFallbackMaster()];
  const importedThemes = new Map<string, Theme>();
  for (const part of stored.length > 0 ? stored.map((m) => m.theme) : [defaultTheme]) {
    if (part) importedThemes.set(part.theme.id, part.theme);
  }
  const themes: Theme[] = [
    ...importedThemes.values(),
    ...BUILT_IN_THEMES.filter((t) => !importedThemes.has(t.id)),
  ];
  const layouts = [
    ...scaleLayoutsToHeight(BUILT_IN_LAYOUTS, logicalHeight),
    ...decoratedLayouts,
  ];

  // px-per-pt for the deck's physical size. The 1920-px canvas
  // represents the source deck's full width; convert that width into
  // inches via EMU, then pts via 72 pts/in. A 13.333-inch widescreen
  // lands on `2`; a 10-inch deck (Google Slides' historical default)
  // on `≈2.667`. The renderer reads this off `meta` so committed text
  // and in-place editing pick up the same scale.
  const slideWidthInches = slideSizeEmu.cx / EMU_PER_INCH;
  const pxPerPt =
    slideWidthInches > 0 ? SLIDE_WIDTH / (slideWidthInches * POINTS_PER_INCH) : undefined;

  // `logicalHeight` (computed above) records a taller/shorter canvas for
  // a non-16:9 deck; a 16:9 deck lands on 1080 and is left absent so
  // authored decks keep their existing JSON shape.
  const firstSlideNumber = attrInt(presentation.documentElement, 'firstSlideNum') ?? 1;
  const document: SlidesDocument = {
    meta: {
      ...(customShows.length > 0 && { customShows }),
      title: 'Imported deck',
      themeId: (primary?.theme ?? defaultTheme)?.theme.id ?? 'default-light',
      masterId: masters[0].id,
      ...(pxPerPt != null ? { pxPerPt } : {}),
      ...(logicalHeight !== SLIDE_HEIGHT ? { slideHeight: logicalHeight } : {}),
      ...(firstSlideNumber !== 1 ? { firstSlideNumber } : {}),
    },
    themes,
    masters,
    layouts,
    slides,
    guides: [],
    ...(sections.length > 0 && { sections }),
  };

  const fonts = await importEmbeddedFonts({
    archive,
    presentation,
    presRels,
    used: collectFontFamilies(document),
    uploadFont: opts.uploadFont,
    report,
  });
  if (fonts.length > 0) document.meta.fonts = fonts;

  return { document, comments: comments.threads, report };
}

function orderedSlidePaths(
  presentation: Document,
  presRels: Map<string, { type: string; target: string }>,
): Array<{ sldId: string; path: string }> {
  const sldIdLst = descendant(presentation, 'sldIdLst');
  if (!sldIdLst) return [];
  const out: Array<{ sldId: string; path: string }> = [];
  for (const sldId of children(sldIdLst, 'sldId')) {
    const rid =
      sldId.getAttributeNS(NS.R, 'id') || sldId.getAttribute('r:id') || undefined;
    if (!rid) continue;
    const rel = presRels.get(rid);
    if (!rel || rel.type !== 'slide') continue;
    out.push({ sldId: attr(sldId, 'id') ?? '', path: resolveRelsTarget('ppt/presentation.xml', rel.target) });
  }
  return out;
}

/**
 * Slide-master part targets in `<p:sldMasterIdLst>` order (the first entry is
 * the presentation's primary master). Falls back to every `slideMaster` rel
 * in rels order when the list is absent. Returns raw rel targets (relative to
 * `ppt/presentation.xml`), de-duplicated.
 */
function orderedMasterTargets(
  presentation: Document,
  presRels: Map<string, { type: string; target: string }>,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const lst = descendant(presentation, 'sldMasterIdLst');
  if (lst) {
    for (const sldMasterId of children(lst, 'sldMasterId')) {
      const rid =
        sldMasterId.getAttributeNS(NS.R, 'id') ||
        sldMasterId.getAttribute('r:id') ||
        undefined;
      if (!rid) continue;
      const rel = presRels.get(rid);
      if (!rel || rel.type !== 'slideMaster' || seen.has(rel.target)) continue;
      seen.add(rel.target);
      out.push(rel.target);
    }
  }
  if (out.length === 0) {
    for (const rel of presRels.values()) {
      if (rel.type !== 'slideMaster' || seen.has(rel.target)) continue;
      seen.add(rel.target);
      out.push(rel.target);
    }
  }
  return out;
}

function readSlideSize(presentation: Document): SourceSlideSize {
  const sldSz = descendant(presentation, 'sldSz');
  if (!sldSz) return { ...DEFAULT_WIDESCREEN_EMU };
  return {
    cx: attrInt(sldSz, 'cx') ?? DEFAULT_WIDESCREEN_EMU.cx,
    cy: attrInt(sldSz, 'cy') ?? DEFAULT_WIDESCREEN_EMU.cy,
  };
}

function pickRelTarget(
  rels: Map<string, { type: string; target: string }>,
  type: string,
): string | undefined {
  for (const rel of rels.values()) {
    if (rel.type === type) return rel.target;
  }
  return undefined;
}
