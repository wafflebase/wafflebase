import type { Block } from '@wafflebase/docs';
import type { MasterBackground } from '../../model/master';
import type { Background, Layout, Slide } from '../../model/presentation';
import { DEFAULT_BACKGROUND, isInheritableFill, SLIDE_HEIGHT, SLIDE_WIDTH } from '../../model/presentation';
import { clone } from '../../model/clone';
import type { SlideCommentThread } from '../../model/comments';
import type { ClrMap } from './color';
import { importComments, type CommentAuthors } from './comments';
import { type EmuScale } from './geometry';
import type { ImageParseContext } from './image';
import type { MasterInheritance, PlaceholderDef } from './inherit';
import { backgroundFill, pinBackground, readBackground } from './background';
import { parseClrMapOverride } from './master';
import { parseRels, relsPathFor, resolveRelsTarget, type PptxRel } from './rels';
import { ImportReport } from './report';
import { parseSpTree, themeContext, type SlideParseContext } from './shape';
import type { FillStyles } from './style-matrix';
import type { ThemePart } from './theme';
import { uploadSounds } from './sounds';
import { tagTextPictures } from './text-picture';
import { parseTextBody } from './text';
import { parseTiming } from './timing';
import { slideTransition } from './transition-map';
import type { PptxArchive } from './unzip';
import type { CustomShow } from '../../model/links';
import { flattenElements } from '../../model/group';
import type { UploadImage, UploadMedia } from './index';
import type { RasterizeSvg } from './media';
import { attr, attrBool, child, descendant, parseXml } from './xml';
import type { TableStyleMap } from './table-style';

/** A `<p:bg>` with the part context its images resolve through. */
export interface BackgroundSource {
  el: Element;
  imageCtx: ImageParseContext;
}

/** What a slide needs of the master its layout belongs to. */
export interface MasterResolution {
  /** Id of the master in the document. */
  id: string;
  /** Whether it is the deck's own master, which slides leave unsaid. */
  primary: boolean;
  inheritance: MasterInheritance;
  background: MasterBackground;
  bg?: BackgroundSource;
  /** The theme part this master names. */
  theme?: ThemePart;
  /** Give the document's master its decoration, once a slide needs it. */
  decorate: () => Promise<void>;
}

/** Per-layout resolution data, keyed by the layout's part path. */
export interface LayoutResolution {
  builtInId: string;
  /** The layout's placeholders; slide placeholders inherit from them. */
  placeholders?: PlaceholderDef[];
  /** The layout's own color map (`<p:clrMapOvr>`), when it has one. */
  clrMap?: ClrMap;
  master?: MasterResolution;
  /**
   * Layout-level `<p:bg>` background (image / solid), when the layout defines
   * a real one. A slide with no `<p:bg>` of its own bakes this at parse time
   * (PPTX inheritance slide → layout). Keyed per layout part path so the
   * collapse of many OOXML layouts onto one built-in id doesn't cross wires.
   */
  background?: Background;
  bg?: BackgroundSource;
  /**
   * The document layout that paints this part's decoration behind the slide,
   * or hides its master's; resolves to `undefined` when it does neither. Lazy,
   * so only layouts a slide uses are parsed, uploaded and stored.
   */
  decorated?: () => Promise<Layout | undefined>;
}

/** Maps from imported OOXML layout part path → resolution data. */
export type LayoutPathToInfo = Map<string, LayoutResolution>;

export interface ParseSlideOptions {
  archive: PptxArchive;
  /** e.g. `'ppt/slides/slide1.xml'` */
  partPath: string;
  /** Pre-built mapping for resolving each slide's layout rel to a built-in layout id. */
  layoutMap: LayoutPathToInfo;
  uploadImage?: UploadImage;
  uploadMedia?: UploadMedia;
  /** The deck's custom shows, which links may start. */
  customShows?: readonly CustomShow[];
  /** Collects what Morph knows each element by. */
  morphKeys?: Map<string, string>;
  rasterizeSvg?: RasterizeSvg;
  scale: EmuScale;
  report: ImportReport;
  /** Height of a slide, 1920 px wide. Absent ⇒ 16:9. */
  slideHeight?: number;
  /** Color map of a slide whose layout does not resolve to a master. */
  clrMap: ClrMap;
  /** `<p:presentation><p:defaultTextStyle>`. */
  defaultTextStyle?: Element;
  /** The deck's theme, for a slide whose layout does not resolve to a master. */
  theme?: ThemePart;
  /** Definitions in `ppt/tableStyles.xml`. Optional. */
  tableStyles?: TableStyleMap;
  /** Resolves the pictures of `tableStyles`. */
  tableStyleImages?: ImageParseContext;
  /** See `SlideParseContext.ownExport`. */
  ownExport?: boolean;
  /** Collects the slide's comment threads, which the slide does not hold. */
  comments?: {
    authors: CommentAuthors;
    threads: SlideCommentThread[];
    /** When the import runs, in ms. */
    now: number;
  };
}

export async function parseSlide(opts: ParseSlideOptions): Promise<Slide | undefined> {
  const xml = await opts.archive.readText(opts.partPath);
  if (!xml) return undefined;
  const doc = parseXml(xml);
  const slideEl = descendant(doc, 'sld');
  if (!slideEl) return undefined;

  const relsPath = relsPathFor(opts.partPath);
  const relsXml = await opts.archive.readText(relsPath);
  const rels = relsXml ? parseRels(relsXml) : new Map<string, PptxRel>();

  // Resolve the layout — slide picks its layout via `slideLayout` rel.
  const layoutInfo = pickLayoutInfo(rels, opts.partPath, opts.layoutMap);
  const master = layoutInfo?.master;
  const clrMapOvr = parseClrMapOverride(slideEl);
  const clrMap =
    clrMapOvr ?? layoutInfo?.clrMap ?? master?.inheritance.clrMap ?? opts.clrMap;

  // "Hide background graphics" leaves the slide on the plain layout.
  await master?.decorate();
  const showDecoration = attrBool(slideEl, 'showMasterSp') !== false;
  const theme = master?.theme ?? opts.theme;
  const decorated = showDecoration ? await layoutInfo?.decorated?.() : undefined;
  const layoutId = decorated?.id ?? layoutInfo?.builtInId ?? 'title-body';

  // Background: the slide's own `<p:cSld><p:bg>` wins; otherwise PPTX
  // inheritance falls to the layout (slide → layout → master). We bake the
  // layout's background here — keyed on the slide's exact layout part path —
  // so a slide with no `<p:bg>` still renders its layout's gradient / image
  // (the collapsed built-in id can't carry it unambiguously).
  const cSld = child(slideEl, 'cSld');
  const bgEl = cSld ? child(cSld, 'bg') : undefined;
  const imageCtx: ImageParseContext = {
    archive: opts.archive,
    slidePartPath: opts.partPath,
    rels,
    uploadImage: opts.uploadImage,
    scale: opts.scale,
    report: opts.report,
    themeColors: theme?.theme.colors,
  };
  tagTextPictures(slideEl, imageCtx);
  await uploadSounds(slideEl, { ...imageCtx, uploadMedia: opts.uploadMedia });
  const background = await resolveSlideBackground(
    bgEl ? { el: bgEl, imageCtx } : undefined,
    layoutInfo,
    clrMap,
    clrMapOvr !== undefined,
    theme?.fillStyles,
  );

  const spTree = cSld ? child(cSld, 'spTree') : undefined;
  // What shows is the master's where the slide leaves its own unsaid.
  const unsaid = !background.image && (!background.fill || isInheritableFill(background.fill));
  const shown: Background = (unsaid && master?.background) || background;
  const slideSize = { w: SLIDE_WIDTH, h: opts.slideHeight ?? SLIDE_HEIGHT };
  const ctx: SlideParseContext = {
    backgroundFill: (frame) =>
      clone(backgroundFill(shown, frame, slideSize, { report: opts.report, themeColors: theme?.theme.colors })),
    archive: opts.archive,
    slidePartPath: opts.partPath,
    rels,
    uploadImage: opts.uploadImage,
    uploadMedia: opts.uploadMedia,
    customShows: opts.customShows,
    morphKeys: opts.morphKeys,
    scale: opts.scale,
    report: opts.report,
    animTargets: new Map(),
    clrMap,
    inherit: {
      layout: layoutInfo?.placeholders,
      master: master?.inheritance,
      defaultTextStyle: opts.defaultTextStyle,
    },
    ...themeContext(theme),
    rasterizeSvg: opts.rasterizeSvg,
    tableStyles: opts.tableStyles,
    tableStyleImages: opts.tableStyleImages,
    ownExport: opts.ownExport,
  };
  const elements = spTree ? await parseSpTree(spTree, ctx) : [];

  const notes = await parseNotes(opts.archive, opts.partPath, rels, opts.report);

  if (opts.comments) {
    const threads = await importComments({
      archive: opts.archive,
      slidePart: opts.partPath,
      slideId: opts.partPath,
      rels,
      authors: opts.comments.authors,
      scale: opts.scale,
      report: opts.report,
      elements,
      spidToElementId: ctx.animTargets!,
      now: opts.comments.now,
    });
    opts.comments.threads.push(...threads);
  }

  const transition = slideTransition(slideEl, opts.report);

  const pictures = flattenElements(elements).filter((el) => el.type === 'image');
  const players = pictures.filter((el) => el.type === 'image' && el.data.media);
  const timing = parseTiming(child(slideEl, 'timing'), {
    spidToElementId: ctx.animTargets!,
    report: opts.report,
    clrMap,
    mediaElementIds: new Set(players.map((el) => el.id)),
    pictureIds: new Set(pictures.map((el) => el.id)),
  });
  const { animations, triggers } = timing;
  for (const el of players) {
    if (el.type === 'image' && el.data.media) Object.assign(el.data.media, timing.media.get(el.id));
  }

  return {
    id: opts.partPath, // stable id keyed on source part path
    layoutId,
    ...(master && !master.primary && { masterId: master.id }),
    ...(!showDecoration && { hideMasterShapes: true as const }),
    background,
    elements,
    notes,
    ...(transition !== undefined && { transition }),
    ...(animations.length > 0 && { animations }),
    ...(triggers.length > 0 && { triggers }),
    ...(attrBool(slideEl, 'show') === false && { hidden: true }),
  };
}

function pickLayoutInfo(
  rels: Map<string, PptxRel>,
  slidePart: string,
  layoutMap: LayoutPathToInfo,
): LayoutResolution | undefined {
  for (const rel of rels.values()) {
    if (rel.type !== 'slideLayout') continue;
    const path = resolveRelsTarget(slidePart, rel.target);
    const mapped = layoutMap.get(path);
    if (mapped) return mapped;
  }
  return undefined;
}

/**
 * A slide's background: its own `<p:bg>`, else the layout's, else left to
 * inherit from its master. A background seen through a color map
 * other than its own part's is resolved again with that map.
 */
async function resolveSlideBackground(
  own: BackgroundSource | undefined,
  layout: LayoutResolution | undefined,
  clrMap: ClrMap,
  overridden: boolean,
  fillStyles: FillStyles | undefined,
): Promise<Background> {
  const master = layout?.master;
  const inherited = clone(DEFAULT_BACKGROUND);
  const remapped = overridden
    ? (layout?.bg ?? master?.bg)
    : layout?.clrMap && !layout.bg
      ? master?.bg
      : undefined;
  // One that cannot be read is passed over, as if the slide left it unsaid.
  for (const source of [own, remapped]) {
    if (!source) continue;
    const parsed = await readBackground(source.el, clrMap, source.imageCtx, fillStyles);
    if (parsed) return pinBackground(parsed, master?.background);
  }
  if (layout?.background) return clone(layout.background);
  return inherited;
}

async function parseNotes(
  archive: PptxArchive,
  slidePart: string,
  rels: Map<string, PptxRel>,
  report: ImportReport,
): Promise<Block[]> {
  let notesTarget: string | undefined;
  for (const rel of rels.values()) {
    if (rel.type === 'notesSlide') {
      notesTarget = rel.target;
      break;
    }
  }
  if (!notesTarget) return [];

  const notesPath = resolveRelsTarget(slidePart, notesTarget);
  const notesXml = await archive.readText(notesPath);
  if (!notesXml) return [];

  const notesDoc = parseXml(notesXml);
  // `<p:notes><p:cSld><p:spTree>` holds the notes placeholders. A
  // notes slide typically contains several shapes — slide image,
  // body placeholder, slide number, header/footer/date — and only
  // `<p:ph type="body">` carries the speaker notes content.
  const spTree = descendant(notesDoc, 'spTree');
  if (!spTree) return [];

  // First pass: look for the body placeholder specifically (PowerPoint
  // emits `<p:ph type="body">` for the notes text host).
  let bodyTxBody: Element | undefined;
  let fallbackTxBody: Element | undefined;
  let fallbackLength = 0;
  for (let i = 0; i < spTree.childNodes.length; i++) {
    const n = spTree.childNodes[i];
    if (n.nodeType !== 1) continue;
    const el = n as Element;
    if (el.localName !== 'sp') continue;
    const txBody = child(el, 'txBody');
    if (!txBody) continue;

    const nvSpPr = child(el, 'nvSpPr');
    const nvPr = nvSpPr ? child(nvSpPr, 'nvPr') : undefined;
    const ph = nvPr ? child(nvPr, 'ph') : undefined;
    const phType = ph ? attr(ph, 'type') : undefined;
    if (phType === 'body') {
      bodyTxBody = txBody;
      break;
    }
    // Track the longest non-placeholder txBody as a fallback in case
    // the deck omits the body placeholder type entirely.
    if (!ph || (phType !== 'sldNum' && phType !== 'hdr' && phType !== 'dt')) {
      const len = (txBody.textContent ?? '').length;
      if (len > fallbackLength) {
        fallbackTxBody = txBody;
        fallbackLength = len;
      }
    }
  }

  const chosen = bodyTxBody ?? fallbackTxBody;
  if (!chosen) return [];
  return parseTextBody(chosen, { report });
}
