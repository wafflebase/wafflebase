/** Browser half of `compare-pptx.mjs`: import a deck, paint it, diff it. */
import { deckSlideHeight, importPptx, SLIDE_WIDTH, type SlidesDocument } from "@wafflebase/slides";
import { createSlideRenderHook } from "../src/app/slides/slide-render-hook";
import { loadDeckFonts } from "../src/app/slides/deck-fonts";
import { rasterizeSvg } from "../src/app/slides/svg-rasterizer";
import { compareImages, loadImage, type Comparison } from "./compare-image";

declare global {
  interface Window {
    __openPptx?: (url: string) => Promise<{ slides: number; notices: string[] }>;
    __comparePptxSlide?: (index: number, refUrl: string) => Promise<Comparison>;
    __paintPptxSheet?: (from: number, to: number) => Promise<{ dataUrl: string; failed: number[] }>;
  }
}

/** Diff grid width; one cell is 4 px of a 1920 px slide. */
const GRID_W = 480;

let current: SlidesDocument | null = null;
let blobUrls: string[] = [];
let releaseFonts = () => {};

async function blobUrl(bytes: Uint8Array, mime: string): Promise<string> {
  const u = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  blobUrls.push(u);
  return u;
}

window.__openPptx = async (url) => {
  blobUrls.forEach((u) => URL.revokeObjectURL(u));
  blobUrls = [];
  const buffer = await (await fetch(url)).arrayBuffer();
  const { document: doc, report } = await importPptx(buffer, {
    uploadImage: blobUrl,
    uploadFont: blobUrl,
    rasterizeSvg,
  });
  current = doc;
  releaseFonts();
  // The product accepts only backend font URLs; here they are our own blobs.
  releaseFonts = await loadDeckFonts(doc, (src) => (blobUrls.includes(src) ? src : null));
  await document.fonts.ready;
  return {
    slides: doc.slides.length,
    notices: report.notices().map((n) => `${n.kind}:${n.count}`),
  };
};

window.__comparePptxSlide = async (index, refUrl) => {
  const doc = current!;
  const oursUrl = await createSlideRenderHook(() => doc).render(index);
  if (!oursUrl) throw new Error(`slide ${index + 1} did not render`);
  const [ref, ours] = await Promise.all([loadImage(refUrl), loadImage(oursUrl)]);
  return compareImages(
    ref,
    ours,
    GRID_W,
    Math.round((GRID_W * ref.naturalHeight) / ref.naturalWidth),
  );
};

/** Slides `from` to `to` (exclusive) on one numbered sheet, and those that did not render. */
window.__paintPptxSheet = async (from, to) => {
  const doc = current!;
  const columns = 3;
  const w = 520;
  const label = 16;
  const h = Math.round((w * deckSlideHeight(doc.meta)) / SLIDE_WIDTH) + label;
  const sheet = document.createElement("canvas");
  sheet.width = columns * (w + 4);
  sheet.height = Math.ceil((to - from) / columns) * (h + 4);
  const ctx = sheet.getContext("2d")!;
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.imageSmoothingQuality = "high";
  ctx.font = "12px sans-serif";
  const failed: number[] = [];
  const hook = createSlideRenderHook(() => doc);
  for (let i = from; i < to; i++) {
    const x = ((i - from) % columns) * (w + 4);
    const y = Math.floor((i - from) / columns) * (h + 4);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(String(i + 1), x + 4, y + 12);
    const url = await hook.render(i);
    if (url) ctx.drawImage(await loadImage(url), x, y + label, w, h - label);
    else failed.push(i + 1);
  }
  return { dataUrl: sheet.toDataURL("image/png"), failed };
};
