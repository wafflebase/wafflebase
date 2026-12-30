/** Browser half of `compare-docx.mjs`: import a document, paint it, diff it. */
import {
  CanvasTextMeasurer,
  DOCS_LAYOUT_OPTIONS,
  DocCanvas,
  DocxImporter,
  clearMeasureCache,
  computeLayout,
  contentWidths,
  docsLayoutOptions,
  getOrLoadImage,
  getPageYOffset,
  layoutRegions,
  pageMargins,
  paginateLayout,
  pushPageMargins,
  regionOnPage,
  regionsOf,
  resolvePageSetup,
  type Block,
  type Document as DocsDocument,
  type DocumentLayout,
  type PaginatedLayout,
  type RegionLayouts,
} from "@wafflebase/docs";
import { browserImageConverter } from "../src/app/docs/hwp-actions";
import { ensureFontLink } from "../src/components/text-formatting/font-catalog";
import { compareImages, loadImage, type Comparison } from "./compare-image";

interface OpenedDocx {
  pages: number;
  /** Families the document names that this machine cannot paint. */
  missingFonts: string[];
  /** Pictures left out by the importer, or that did not load. */
  imagesSkipped: number;
}

declare global {
  interface Window {
    __openDocx?: (url: string) => Promise<OpenedDocx>;
    __compareDocxPage?: (index: number, refUrl: string | null) => Promise<Comparison>;
  }
}

/** Page images are 144 dpi, the resolution `compare-docx.mjs` rasterizes at. */
const PX_PER_CSS_PX = 144 / 96;
/** One diff cell is 1 pt. */
const PX_PER_CELL = 2;
const IMAGE_TIMEOUT_MS = 10_000;

interface Laid {
  body: DocumentLayout;
  regions: RegionLayouts;
  paginated: PaginatedLayout;
}

const measurer = new CanvasTextMeasurer();
let current: { doc: DocsDocument; laid: Laid } | null = null;
let blobUrls: string[] = [];

/** The editor's own layout pass (`recomputeLayout` in `view/editor.ts`). */
function layOut(doc: DocsDocument): Laid {
  const setup = resolvePageSetup(doc.pageSetup);
  const lay = (blocks: Block[], width: number | number[], options = DOCS_LAYOUT_OPTIONS) =>
    computeLayout(
      blocks,
      measurer,
      width,
      undefined,
      undefined,
      undefined,
      doc.styles,
      { ...options, surface: "light" },
    ).layout;
  const body = lay(doc.blocks, contentWidths(doc.blocks, setup), docsLayoutOptions(doc));
  const regions = layoutRegions(doc, setup, lay, measurer);
  const paginated = paginateLayout(body, pushPageMargins(doc, setup, regions));
  return { body, regions, paginated };
}

function paintPage({ doc, laid }: NonNullable<typeof current>, index: number) {
  const { width, height } = laid.paginated.pages[index];
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * PX_PER_CSS_PX);
  canvas.height = Math.round(height * PX_PER_CSS_PX);
  const painter = new DocCanvas(canvas, true, measurer);
  painter.getContext().scale(PX_PER_CSS_PX, PX_PER_CSS_PX);
  const none = undefined;
  painter.render(
    laid.paginated, getPageYOffset(laid.paginated, index), width, height,
    none, none, false, none, none, laid.body, none, none, 1,
    (side, page) => {
      const { left, right } = pageMargins(laid.paginated, page);
      return regionOnPage(doc, laid.regions, side, page, laid.paginated.pages[page].width - left - right);
    },
  );
  return canvas;
}

function* inlinesOf(blocks: Block[]): Generator<Block["inlines"][number]> {
  for (const block of blocks) {
    yield* block.inlines ?? [];
    for (const row of block.tableData?.rows ?? []) {
      for (const cell of row.cells) yield* inlinesOf(cell.blocks);
    }
  }
}

/** Fill the renderer's image cache; false when the picture does not load. */
async function imageReady(src: string): Promise<boolean> {
  const deadline = performance.now() + IMAGE_TIMEOUT_MS;
  while (!getOrLoadImage(src, () => {})) {
    if (performance.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, 20));
  }
  return true;
}

/** Whether `family` itself is installed or loaded, not a fallback for it. */
function hasFont(family: string): boolean {
  const ctx = document.createElement("canvas").getContext("2d")!;
  const width = (font: string) => {
    ctx.font = `72px ${font}`;
    return ctx.measureText("mmmmWWWiiill10가나다").width;
  };
  return ["monospace", "serif"].some(
    (generic) => width(`${JSON.stringify(family)}, ${generic}`) !== width(generic),
  );
}

window.__openDocx = async (url) => {
  current = null;
  blobUrls.forEach((u) => URL.revokeObjectURL(u));
  blobUrls = [];
  let imagesSkipped = 0;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`could not read ${url}`);
  const doc = await DocxImporter.import(
    await response.arrayBuffer(),
    async (data) => {
      const u = URL.createObjectURL(data);
      blobUrls.push(u);
      return u;
    },
    undefined,
    { convertImage: browserImageConverter, onImageSkipped: () => imagesSkipped++ },
  );
  const inlines = [doc.blocks, ...regionsOf(doc).map(([, region]) => region.blocks)].flatMap(
    (blocks) => [...inlinesOf(blocks)],
  );
  const srcs = new Set(inlines.flatMap((i) => (i.style.image ? [i.style.image.src] : [])));
  const ready = await Promise.all([...srcs].map(imageReady));
  imagesSkipped += ready.filter((ok) => !ok).length;

  // The editor loads the bootstrap web fonts and nothing else on open.
  await ensureFontLink("Noto Sans KR");
  // Painting is what requests a face, and a new face moves lines, which can
  // bring other characters' subsets in: repeat until a pass requests nothing.
  for (let pass = 0; ; pass++) {
    clearMeasureCache();
    current = { doc, laid: layOut(doc) };
    for (let i = 0; i < current.laid.paginated.pages.length; i++) paintPage(current, i);
    if (document.fonts.status === "loaded") break;
    if (pass === 9) throw new Error("web fonts did not settle");
    await document.fonts.ready;
  }
  const families = new Set(
    inlines.flatMap((i) => (i.text.trim() && i.style.fontFamily ? [i.style.fontFamily] : [])),
  );
  return {
    pages: current.laid.paginated.pages.length,
    missingFonts: [...families].filter((f) => !hasFont(f)).sort(),
    imagesSkipped,
  };
};

/** `source` at its own size on a white `w` x `h` page. */
function onPage(source: HTMLCanvasElement | HTMLImageElement | null, w: number, h: number) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  if (source) ctx.drawImage(source, 0, 0);
  return canvas;
}

/** A page only one side has is compared with a blank one. */
window.__compareDocxPage = async (index, refUrl) => {
  if (!current) throw new Error("no document is open");
  const ours = index < current.laid.paginated.pages.length ? paintPage(current, index) : null;
  const ref = refUrl ? await loadImage(refUrl) : null;
  const w = Math.max(ours?.width ?? 0, ref?.naturalWidth ?? 0);
  const h = Math.max(ours?.height ?? 0, ref?.naturalHeight ?? 0);
  return compareImages(
    onPage(ref, w, h),
    onPage(ours, w, h),
    Math.round(w / PX_PER_CELL),
    Math.round(h / PX_PER_CELL),
    { text: true },
  );
};
