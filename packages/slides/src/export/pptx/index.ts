/**
 * PPTX export orchestrator.
 *
 * `exportPptx` assembles a complete `.pptx` archive from a `SlidesDocument`:
 *   1. Pre-scans all elements for image `src` values (deduped).
 *   2. Optionally fetches each image via `opts.fetchImage` and adds media parts.
 *   3. Emits theme / master / layout parts with the correct rel chain.
 *   4. Emits each slide part; wires slide→layout rels and image rels per slide.
 *   5. Emits `ppt/presentation.xml` with slide-id list and master-id list.
 *   6. Returns `writer.build()` — a complete in-memory zip as `Uint8Array`.
 *
 * ## Rel chain (mirrors what import/pptx/index.ts traverses)
 *   _rels/.rels              → ppt/presentation.xml (officeDocument)
 *   ppt/_rels/presentation.xml.rels
 *     → ppt/theme/theme1.xml     (theme)
 *     → ppt/slideMasters/slideMasterN.xml  (slideMaster, one per master used)
 *     → ppt/slides/slideN.xml    (slide, one per slide)
 *   ppt/slideMasters/_rels/slideMasterN.xml.rels
 *     → ppt/theme/themeN.xml     (theme)
 *     → ppt/slideLayouts/slideLayoutM.xml  (slideLayout, one per layout)
 *   ppt/slideLayouts/_rels/slideLayoutN.xml.rels
 *     → ppt/slideMasters/slideMasterM.xml  (slideMaster)
 *   ppt/slides/_rels/slideN.xml.rels
 *     → ppt/slideLayouts/slideLayoutM.xml  (slideLayout — the slide's layout)
 *     → ppt/media/imageK.{ext}             (image, one per image element)
 *     → ppt/charts/chartK.xml              (chart, one per chart element)
 *   ppt/charts/_rels/chartK.xml.rels
 *     → ppt/embeddings/…K.xlsx             (its data, for "Edit Data")
 *
 * ## Image handling
 *   If `opts.fetchImage` is absent and a slide has image elements whose `src`
 *   is a data-URL or remote URL that cannot be resolved at build time, we
 *   throw a clear error rather than silently writing broken rId references.
 *   Callers that don't need images can pass a deck with no image elements and
 *   omit `opts.fetchImage`.
 *
 * ## Embedded fonts
 *   See `embedded-fonts.ts`. Optional via `opts.fetchFont`; never fails the export.
 *
 * ## Content types added
 *   - presentation.xml:    presentationml.presentation.main+xml
 *   - theme/themeN.xml:    theme+xml
 *   - slideMasters/…:      presentationml.slideMaster+xml
 *   - slideLayouts/…:      presentationml.slideLayout+xml
 *   - slides/slideN.xml:   presentationml.slide+xml
 *   - charts/chartN.xml:   drawingml.chart+xml
 *   - slides/notesN.xml:   presentationml.notesSlide+xml
 */

import type { BackgroundImage, Layout, Slide, SlidesDocument } from '../../model/presentation.js';
import type { Master } from '../../model/master.js';
import { representativeColor, resolveColor, type Fill, type Theme } from '../../model/theme.js';
import { imageDpi } from '../../model/image-dpi.js';
import { readPaint } from '../../model/paint.js';
import { picturesOf, readCrop } from '../../model/picture.js';
import {
  deckSlideHeight,
  isInheritableFill,
  resolveBackgroundFill,
  resolveBackgroundImage,
  slideMaster,
  slideStaticElements,
  slideTheme,
  SLIDE_WIDTH,
} from '../../model/presentation.js';
import { BUILT_IN_LAYOUTS } from '../../model/layout.js';
import { fieldContext, withLiveFields } from '../../model/fields.js';
import { normalizeCustomShows, readLink } from '../../model/links.js';
import { readMedia, readSound } from '../../model/media.js';
import { yieldToPaint } from '../yield.js';
import type { Element, ImageElement } from '../../model/element.js';
import { buildElementWorldLookup, flattenElements } from '../../model/group.js';
import type { ConnectorElement } from '../../model/connector.js';
import { connectorExportFrame, connectorGlue, connectorTargets, groupRotation } from './connector-frame.js';
import { chartToPart } from './chart.js';
import { connectorLabelTextBox } from './connector-label.js';
import { PptxWriter } from './zip.js';
import { REL_TYPES } from './templates.js';
import { themeToXml } from './theme.js';
import { defaultLight } from '../../themes/default-light.js';
import { masterToXml, sldLayoutIdLstXml, type LayoutId } from './master.js';
import { layoutToXml } from './layout.js';
import { notesMasterToXml, notesSlideToXml, slideWithIds } from './slide.js';
import { FIRST_SLIDE_ID, presentationToXml } from './presentation.js';
import {
  CommentAuthorList,
  commentRelExtXml,
  commentsToXml,
  CT_COMMENT_AUTHORS,
  CT_COMMENTS,
} from './comments.js';
import type { SlideCommentThread } from '../../model/comments.js';
import { embedFonts } from './embedded-fonts.js';
import type { ElementXmlCtx } from './group.js';
import type { MediaSize } from './picture.js';
import { imageNaturalSize } from '@wafflebase/core/image-size';
import { exportTextScale, toExportScale, withPaintedDefaults, withPaintedListIndents } from './physical-scale.js';

// ---------------------------------------------------------------------------
// Public interface
// ---------------------------------------------------------------------------

export interface ExportPptxOptions {
  /**
   * Called once per unique image `src` across slides, layouts and masters. Must return the
   * raw image bytes and MIME type so the exporter can embed the file in the
   * `ppt/media/` directory.
   *
   * Required if the deck contains `ImageElement` elements. Omit only when
   * the deck has no images — attempting to export a deck with images without
   * this option throws a clear error rather than writing broken XML.
   */
  fetchImage?: (src: string) => Promise<{ bytes: Uint8Array; mime: string }>;
  /**
   * Opt in to surviving an image `fetchImage` could not deliver: the failure
   * is reported here and the element is left out of its slide, instead of
   * failing the whole deck.
   *
   * Supplying it is the choice, so it never happens by default. The CLI
   * passes one because its SSRF guard makes a refused `src` an ordinary
   * outcome — the same reason the docs PDF/DOCX exporters take a reporter —
   * while the browser export keeps the loud failure its UI can report.
   */
  onImageError?: (src: string, error: unknown) => void;
  /**
   * Called once per font file in `meta.fonts` the deck uses, always with a
   * `/fonts/<id>` path on our own backend. Without it no font is embedded.
   */
  fetchFont?: (src: string) => Promise<Uint8Array>;
  /**
   * A font that could not be fetched, or whose `fsType` forbids embedding.
   * The deck exports without it either way: its text keeps the family name.
   */
  onFontError?: (src: string, error: unknown) => void;
  /**
   * Called once per video or sound of the deck, always with a `/media/<id>`
   * path on our own backend. Without it, or when it fails, only the poster is
   * written.
   */
  fetchMedia?: (src: string) => Promise<Uint8Array>;
  onMediaError?: (src: string, error: unknown) => void;
  /**
   * The deck's review comments, which a document does not hold. A thread whose
   * slide is gone has no place in a file and is left out; `onCommentsDropped` is
   * told how many were.
   */
  comments?: readonly SlideCommentThread[];
  onCommentsDropped?: (threads: number) => void;
  /**
   * Told how many embedded objects are left out: the frame of one cannot turn,
   * so a picture that was turned goes without it.
   */
  onObjectsDropped?: (objects: number) => void;
  /** Progress callback: `(done, total, 'slides')` once before work, then after each serialized slide. */
  onProgress?: (done: number, total: number, phase: string) => void;
}

// ---------------------------------------------------------------------------
// MIME → file extension helper
// ---------------------------------------------------------------------------

/** Map a MIME type to the file extension used in `ppt/media/`. */
function extFromMime(mime: string): string {
  switch (mime.toLowerCase()) {
    case 'image/png':
      return 'png';
    case 'image/jpeg':
    case 'image/jpg':
      return 'jpg';
    case 'image/gif':
      return 'gif';
    case 'image/webp':
      return 'webp';
    case 'image/bmp':
      return 'bmp';
    default:
      return 'png';
  }
}

// ---------------------------------------------------------------------------
// Content-type constants
// ---------------------------------------------------------------------------

const CT_PRESENTATION =
  'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml';
const CT_THEME =
  'application/vnd.openxmlformats-officedocument.theme+xml';
const CT_SLIDE_MASTER =
  'application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml';
const CT_SLIDE_LAYOUT =
  'application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml';
const CT_SLIDE =
  'application/vnd.openxmlformats-officedocument.presentationml.slide+xml';
const CT_NOTES_MASTER =
  'application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml';
const CT_NOTES =
  'application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml';

// ---------------------------------------------------------------------------
// Main orchestrator
// ---------------------------------------------------------------------------

/**
 * Export a `SlidesDocument` to a `.pptx` binary (zip archive) returned as
 * `Uint8Array`. The bytes can be written directly to a file or served as a
 * download response.
 *
 * Node consumers should import this from `@wafflebase/slides/node`. Browser
 * consumers can import from `@wafflebase/slides` (same symbol, same code —
 * the orchestrator itself is DOM-free).
 */
export async function exportPptx(
  input: SlidesDocument,
  opts: ExportPptxOptions = {},
): Promise<Uint8Array> {
  // Write the page at its physical scale, spelling out the font, insets
  // and list indents wafflebase paints with — see `physical-scale.ts`.
  const deck = toExportScale(withPaintedListIndents(withPaintedDefaults(input)));
  // Chart text is not in a text body, so it is scaled as it is written.
  const textScale = exportTextScale(input);
  const writer = new PptxWriter();

  // -------------------------------------------------------------------------
  // Step 1: Pre-scan the pictures of all slides and of the masters and layouts
  // to emit (dedup by src).
  // -------------------------------------------------------------------------
  const mastersToEmit = selectMasters(deck);
  const allImageSrcs = new Set<string>();
  for (const elements of [
    ...mastersToEmit.flatMap(({ master, layouts }) =>
      [master, ...layouts].map((owner) => owner?.staticElements ?? []),
    ),
    ...deck.slides.map((s) => s.elements),
  ]) {
    for (const { src } of picturesOf(elements)) allImageSrcs.add(src);
  }
  for (const owner of [
    ...mastersToEmit.flatMap(({ master, layouts }) => [master, ...layouts]),
    ...deck.slides,
  ]) {
    if (owner?.background?.image?.src) allImageSrcs.add(owner.background.image.src);
  }

  // -------------------------------------------------------------------------
  // Step 2: Fetch + add media; build src→mediaPath map.
  // -------------------------------------------------------------------------
  // src → the relative path under ppt/ (e.g. "media/image1.png")
  const srcToMediaPath = new Map<string, string>();
  // src → natural size, for baking `data.fit` and tiles (null when unreadable)
  const srcToSize = new Map<string, MediaSize | null>();

  if (allImageSrcs.size > 0) {
    if (!opts.fetchImage) {
      throw new Error(
        'exportPptx: deck contains image elements but `opts.fetchImage` is not provided. ' +
          'Supply a `fetchImage` implementation that returns { bytes, mime } for each image src.',
      );
    }
    for (const src of allImageSrcs) {
      let fetched: { bytes: Uint8Array; mime: string };
      try {
        fetched = await opts.fetchImage(src);
      } catch (error) {
        // No reporter means the caller never opted into a partial deck, so
        // the failure is theirs to handle. With one, the src stays out of the
        // media map and `resolveImageRId` drops the element.
        if (!opts.onImageError) throw error;
        opts.onImageError(src, error);
        continue;
      }
      const ext = extFromMime(fetched.mime);
      const mediaPath = writer.addMedia(fetched.bytes, ext);
      srcToMediaPath.set(src, mediaPath);
      const size = imageNaturalSize(fetched.bytes);
      srcToSize.set(src, size && { ...size, dpi: imageDpi(fetched.bytes) });
    }
  }

  const mediaPaths = new Map<string, string>();
  if (opts.fetchMedia) {
    const players = deck.slides
      .flatMap((s) => flattenElements(s.elements))
      .flatMap((el) => (el.type === 'image' && readMedia(el.data.media)?.src) || []);
    const parts = [deck.slides, ...mastersToEmit.flatMap(({ master, layouts }) => [master, ...layouts])];
    for (const src of new Set([...players, ...soundsIn(parts)])) {
      try {
        const ext = src.slice(src.lastIndexOf('.') + 1).toLowerCase();
        mediaPaths.set(src, writer.addMedia(await opts.fetchMedia(src), ext));
      } catch (error) {
        opts.onMediaError?.(src, error);
      }
    }
  }

  // Builds the serializer context of one slide, layout or master part. Image and
  // hyperlink rels are part-local (each part has its own .rels file), so they
  // are deduped per part.
  let objectsDropped = 0;
  const elementContext = (partPath: string, elements: Element[]): ElementXmlCtx => {
    const worldLookup = buildElementWorldLookup(elements);
    const targets = (el: ConnectorElement) => connectorTargets(el, elements, worldLookup);
    const rIds = new Map<string, string>();
    const once = (key: string, add: () => string): string => {
      const rId = rIds.get(key) ?? add();
      rIds.set(key, rId);
      return rId;
    };
    const imageRId = (src: string): string | null => {
      const mediaPath = srcToMediaPath.get(src);
      // Every src was pre-scanned, so the only way one is missing is a fetch
      // the caller chose to survive via `onImageError`. `null` drops the
      // picture rather than writing an invalid `r:embed=""`; with no
      // reporter the fetch loop above already threw.
      if (!mediaPath) return null;
      return once(`image:${src}`, () =>
        writer.addRel(partPath, REL_TYPES.image, `../${mediaPath}`),
      );
    };
    return {
      resolveImageRId: (el: ImageElement) => imageRId(el.data.src),
      resolvePicture: (src) => {
        const rId = imageRId(src);
        return rId ? { rId, size: srcToSize.get(src) ?? null } : null;
      },
      resolveImageSize: (el) => srcToSize.get(el.data.src) ?? null,
      resolveMediaRIds: (el) => {
        const media = readMedia(el.data.media);
        const path = media && mediaPaths.get(media.src);
        if (!media || !path) return null;
        return {
          media,
          embed: once(`media:${path}`, () => writer.addRel(partPath, REL_TYPES.media, `../${path}`)),
          link: once(`${media.kind}:${path}`, () => writer.addRel(partPath, REL_TYPES[media.kind], `../${path}`)),
        };
      },
      connectorFrame: (el) => ({ ...connectorExportFrame(el, targets(el)), groupRotation: groupRotation(el, elements) }),
      connectorGlue: (el) => connectorGlue(el, targets(el)),
      connectorLabel: (el) => connectorLabelTextBox(el, targets(el)),
      addChart: (el) => {
        const part = chartToPart(el.data, textScale, (src) => srcToSize.get(src));
        if (!part) return null;
        const media = part.pictures.map((src) => srcToMediaPath.get(src)!);
        const path = writer.addChart(part.xml, part.workbook, part.ex, media);
        return writer.addRel(partPath, part.ex ? REL_TYPES.chartEx : REL_TYPES.chart, `../${path}`);
      },
      onObjectDropped: () => void objectsDropped++,
      addObject: (object) =>
        writer.addRel(
          partPath, object.isPackage ? REL_TYPES.package : REL_TYPES.oleObject, `../${writer.addEmbedding(object)}`,
        ),
      resolveHyperlinkRId: Object.assign((href: string) => {
        const target = readLink(href);
        if (target?.kind === 'show') {
          const show = normalizeCustomShows(deck.meta.customShows).findIndex((s) => s.id === target.showId);
          return show < 0 ? null : String(show);
        }
        if (target?.kind !== 'slide') {
          // An external URL (`TargetMode="External"`).
          return once(`link:${href}`, () => writer.addRel(partPath, REL_TYPES.hyperlink, href, true));
        }
        const to = deck.slides.findIndex((s) => s.id === target.slideId);
        if (to < 0) return null;
        return once(`link:${href}`, () =>
          writer.addRel(partPath, REL_TYPES.slide, `../slides/slide${to + 1}.xml`),
        );
      }, {
        sound: (src: string) => {
          const path = mediaPaths.get(src);
          return path ? once(`audio:${path}`, () => writer.addRel(partPath, REL_TYPES.audio, `../${path}`)) : null;
        },
      }),
    };
  };

  // -------------------------------------------------------------------------
  // Steps 3 and 4: theme, master and layout parts.
  //
  // Each master gets a theme part of its own, as PowerPoint requires, and its
  // own copy of the layouts its slides use. The rel chain:
  //   presentation → first theme, and every master (added in step 6)
  //   master → theme, and each of its layouts
  //   layout → master
  //   slide → one layout
  // -------------------------------------------------------------------------
  const layoutPaths: Array<{ master: Master | undefined; byId: Map<string, string>; first: string }> = [];
  const masterIds: number[] = [];
  // Master and layout ids share one space, from 2^31.
  let nextId = 2147483648;
  let layoutCount = 0;

  mastersToEmit.forEach(({ master, theme, layouts }, m) => {
    const masterFile = `slideMasters/slideMaster${m + 1}.xml`;
    const masterPath = `ppt/${masterFile}`;
    masterIds.push(nextId++);
    if (theme) {
      const themeFile = `theme/theme${m + 1}.xml`;
      writer.addPart(`ppt/${themeFile}`, themeToXml(theme, m + 1), CT_THEME);
      writer.addRel(masterPath, REL_TYPES.theme, `../${themeFile}`);
    }

    const byId = new Map<string, string>();
    const layoutIds: LayoutId[] = layouts.map((layout) => {
      const n = ++layoutCount;
      const layoutFile = `slideLayouts/slideLayout${n}.xml`;
      const layoutPath = `ppt/${layoutFile}`;
      const ctx = elementContext(layoutPath, layout.staticElements ?? []);
      writer.addPart(layoutPath, layoutToXml(withInheritedBackground(layout, master), n, ctx), CT_SLIDE_LAYOUT);
      writer.addRel(layoutPath, REL_TYPES.slideMaster, `../${masterFile}`);
      // The first of a repeated id wins, as in the canvas's lookup.
      if (!byId.has(layout.id)) byId.set(layout.id, layoutPath);
      return {
        id: nextId++,
        rId: writer.addRel(masterPath, REL_TYPES.slideLayout, `../${layoutFile}`),
      };
    });
    layoutPaths.push({ master, byId, first: byId.get(layouts[0].id)! });

    // The master lists its layouts, so its XML comes after them.
    writer.addPart(
      masterPath,
      master
        ? masterToXml(master, layoutIds, elementContext(masterPath, master.staticElements ?? []))
        : fallbackMasterXml(layoutIds),
      CT_SLIDE_MASTER,
    );
  });

  // -------------------------------------------------------------------------
  // Step 5: Slide parts — emit each slide, wire image + layout rels.
  // -------------------------------------------------------------------------
  const slideRIds: string[] = [];
  const commentAuthors = new CommentAuthorList();
  let commentParts = 0;
  let hasNotes = false;
  const slideIds = new Set(deck.slides.map((s) => s.id));
  const lost = (opts.comments ?? []).filter((t) => !slideIds.has(t.anchor.slideId)).length;
  if (lost > 0) opts.onCommentsDropped?.(lost);

  const onProgress = opts.onProgress;
  const slideTotal = deck.slides.length;
  onProgress?.(0, slideTotal, 'slides');

  for (let i = 0; i < slideTotal; i++) {
    const stored = deck.slides[i];
    // A field is written with the text it shows now.
    const slide = {
      ...stored,
      elements: [...withLiveFields(stored.elements, fieldContext(stored, deck))],
    };
    const slidePath = `ppt/slides/slide${i + 1}.xml`;

    // A slide with no background of its own (a bare `background` role fill,
    // the legacy default, counts as none) writes none, and inherits from the
    // layout and master parts. Otherwise write what it shows: a fill and a
    // picture inherit separately in the model but are one property in OOXML.
    const shown = { fill: resolveBackgroundFill(slide, deck), image: resolveBackgroundImage(slide, deck) };
    const inherits = !slide.background.image && (!slide.background.fill || isInheritableFill(slide.background.fill));
    const slideForXml =
      liftBackgroundPicture(slide, shown, deck) ?? { ...slide, background: inherits ? {} : shown };
    const ctx = elementContext(slidePath, slideForXml.elements);

    // Emit slide XML, and its comments beside it.
    const written = slideWithIds(slideForXml, ctx);
    let slideXml = written.xml;
    const threads = (opts.comments ?? []).filter((t) => t.anchor.slideId === stored.id);
    if (threads.length > 0) {
      const file = `comments/modernComment${++commentParts}.xml`;
      const xml = commentsToXml(threads, slide, written, FIRST_SLIDE_ID + i, commentAuthors);
      writer.addPart(`ppt/${file}`, xml, CT_COMMENTS);
      const rId = writer.addRel(slidePath, REL_TYPES.comments, `../${file}`);
      slideXml = slideXml.replace(/<\/p:sld>$/, `${commentRelExtXml(rId)}</p:sld>`);
    }
    writer.addPart(slidePath, slideXml, CT_SLIDE);

    // Determine this slide's layout under its master, else that master's first.
    const master = slideMaster(slide, deck);
    const owner = layoutPaths.find((p) => p.master === master) ?? layoutPaths[0];
    const resolvedLayoutPath = owner.byId.get(slide.layoutId) ?? owner.first;

    // Image rels are added during slideToXml() via resolveImageRId.
    // Add the layout rel after so it follows any image rels in rId order.
    writer.addRel(slidePath, REL_TYPES.slideLayout, `../${resolvedLayoutPath.slice('ppt/'.length)}`);

    // Notes slide — if the slide has non-empty notes, emit a notes part.
    if (slide.notes && slide.notes.length > 0) {
      const notesPath = `ppt/notesSlides/notesSlide${i + 1}.xml`;
      writer.addPart(notesPath, notesSlideToXml(slide.notes), CT_NOTES);
      writer.addRel(slidePath, REL_TYPES.notesSlide, `../notesSlides/notesSlide${i + 1}.xml`);
      writer.addRel(notesPath, REL_TYPES.notesMaster, '../notesMasters/notesMaster1.xml');
      writer.addRel(notesPath, REL_TYPES.slide, `../slides/slide${i + 1}.xml`);
      hasNotes = true;
    }

    // Collect the rId for this slide in presentation.xml.rels (added below).
    const slideRId = writer.addRel(
      'ppt/presentation.xml',
      REL_TYPES.slide,
      `slides/slide${i + 1}.xml`,
    );
    slideRIds.push(slideRId);
    onProgress?.(i + 1, slideTotal, 'slides');
    // Only yield on the interactive (progress-reporting) path; headless/CLI
    // exports gain nothing from the extra event-loop turn per slide.
    if (onProgress && i + 1 < slideTotal) await yieldToPaint();
  }

  // -------------------------------------------------------------------------
  // Step 6: presentation.xml → master rel + theme rel.
  // -------------------------------------------------------------------------
  const masterRefs = masterIds.map((id, m) => ({
    id,
    rId: writer.addRel(
      'ppt/presentation.xml',
      REL_TYPES.slideMaster,
      `slideMasters/slideMaster${m + 1}.xml`,
    ),
  }));

  if (mastersToEmit[0].theme) {
    writer.addRel('ppt/presentation.xml', REL_TYPES.theme, 'theme/theme1.xml');
  }
  let notesMasterRId: string | undefined;
  if (hasNotes) {
    const n = mastersToEmit.length + 1;
    writer.addPart(`ppt/theme/theme${n}.xml`, themeToXml(mastersToEmit[0].theme ?? defaultLight, n), CT_THEME);
    writer.addPart('ppt/notesMasters/notesMaster1.xml', notesMasterToXml(), CT_NOTES_MASTER);
    writer.addRel('ppt/notesMasters/notesMaster1.xml', REL_TYPES.theme, `../theme/theme${n}.xml`);
    notesMasterRId = writer.addRel('ppt/presentation.xml', REL_TYPES.notesMaster, 'notesMasters/notesMaster1.xml');
  }
  if (objectsDropped > 0) opts.onObjectsDropped?.(objectsDropped);
  if (commentParts > 0) {
    writer.addPart('ppt/authors.xml', commentAuthors.toXml(), CT_COMMENT_AUTHORS);
    writer.addRel('ppt/presentation.xml', REL_TYPES.commentAuthors, 'authors.xml');
  }

  // -------------------------------------------------------------------------
  // Step 7: presentation.xml part.
  // -------------------------------------------------------------------------
  writer.addPart(
    'ppt/presentation.xml',
    presentationToXml(deck, slideRIds, masterRefs, await embedFonts(input, writer, opts), notesMasterRId),
    CT_PRESENTATION,
  );

  // -------------------------------------------------------------------------
  // Step 8: Build and return the zip.
  // -------------------------------------------------------------------------
  return writer.build();
}

const SOUND_KEYS = new Set(['sound', 'linkSound', 'hoverSound', 'hrefSound']);

/** The files of the sounds that go with transitions, effects and links anywhere in `node`. */
function soundsIn(node: unknown, depth = 0): string[] {
  if (!node || typeof node !== 'object' || depth > 40) return [];
  return Object.entries(node).flatMap(([key, value]) => {
    const sound = SOUND_KEYS.has(key) ? readSound(value) : undefined;
    return sound && sound !== 'stop' ? [sound.src] : soundsIn(value, depth + 1);
  });
}

/**
 * `slide` with the picture of its background as its lowest element, when the
 * fill under that picture shows through it: `<p:bgPr>` holds only one of the
 * two. The decoration of the layout and master belongs above the picture, so
 * the slide takes it over. `undefined` when nothing would be lost, which
 * includes a white fill: that is what PowerPoint has under a background.
 *
 * Only a picture made translucent by the deck is noticed, not one whose file
 * has transparent pixels.
 */
function liftBackgroundPicture(
  slide: Slide,
  { fill, image }: { fill: Fill; image?: BackgroundImage },
  deck: SlidesDocument,
): Slide | undefined {
  if (!image) return undefined;
  const { x, y, w, h } = readCrop(image.crop) ?? { x: 0, y: 0, w: 1, h: 1 };
  const covers = x >= 0 && y >= 0 && x + w <= 1.0001 && y + h <= 1.0001;
  if (covers && (image.opacity ?? 1) >= 1) return undefined;
  const theme = slideTheme(slide, deck);
  const isPlain = fill.kind !== 'gradient' && !readPaint(fill);
  if (isPlain && theme && /^#f{6}$/i.test(resolveColor(representativeColor(fill), theme))) return undefined;
  const decoration = slideStaticElements(slide, deck);
  const picture: ImageElement = {
    id: `${slide.id}-background`,
    type: 'image',
    frame: { x: 0, y: 0, w: SLIDE_WIDTH, h: deckSlideHeight(deck.meta), rotation: 0 },
    data: { ...image },
  };
  return {
    ...slide,
    background: { fill },
    elements: [picture, ...decoration, ...slide.elements],
    ...(decoration.length ? { hideMasterShapes: true } : {}),
  };
}

const hasBackground = (l: Layout): boolean => !!(l.background?.fill || l.background?.image);

/**
 * `layout` with the half of the background it leaves to `master` filled in,
 * since a `<p:bg>` replaces the inherited one whole.
 */
function withInheritedBackground(layout: Layout, master: Master | undefined): Layout {
  if (!hasBackground(layout)) return layout;
  return { ...layout, background: { ...master?.background, ...layout.background } };
}

interface MasterToEmit {
  /** Absent when the deck has no masters. */
  master: Master | undefined;
  theme: Theme | undefined;
  /** Never empty. */
  layouts: Layout[];
}

/** The deck's own master, then each other one a slide is on. */
function selectMasters(deck: SlidesDocument): MasterToEmit[] {
  const own = slideMaster({}, deck) ?? deck.masters[0];
  const masters = new Set([own, ...deck.slides.map((s) => slideMaster(s, deck) ?? own)]);
  return [...masters].map((master) => ({
    master,
    theme: slideTheme({ masterId: master?.id }, deck) ?? deck.themes[0],
    layouts: selectLayouts(
      deck,
      master,
      deck.slides.filter((s) => (slideMaster(s, deck) ?? own) === master),
    ),
  }));
}

/**
 * The layouts to write under `master`: its own, plus any its `slides` use. The
 * first is where a slide with an unknown layout lands, so it must add nothing
 * to the slide: with no such one, a blank goes before them.
 */
function selectLayouts(
  deck: SlidesDocument,
  master: Master | undefined,
  slides: readonly Slide[],
): Layout[] {
  const used = new Set(slides.map((s) => s.layoutId));
  const isPlain = (l: Layout): boolean =>
    !l.staticElements?.length && !l.hideMasterShapes && !hasBackground(l);
  const picked = deck.layouts.filter((l) => l.masterId === master?.id || used.has(l.id));
  const plain = picked.find(isPlain) ?? BUILT_IN_LAYOUTS[0];
  return [plain, ...picked.filter((l) => l !== plain)];
}

// ---------------------------------------------------------------------------
// Fallback master XML (used when the deck has no masters at all — rare)
// ---------------------------------------------------------------------------

/**
 * Emit a bare-minimum slide master when the deck has no master records.
 * This avoids a crash while still producing a structurally valid archive.
 */
function fallbackMasterXml(layoutIds: readonly LayoutId[]): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<p:sldMaster` +
    ` xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"` +
    ` xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"` +
    ` xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"` +
    `>` +
    `<p:cSld>` +
    `<p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill></p:bgPr></p:bg>` +
    `<p:spTree>` +
    `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
    `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
    `</p:spTree>` +
    `</p:cSld>` +
    `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>` +
    sldLayoutIdLstXml(layoutIds) +
    `</p:sldMaster>`
  );
}
