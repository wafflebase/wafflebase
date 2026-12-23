/** Browser half of `compare-pptx.mjs`: import a deck, paint it, diff it. */
import { importPptx, type SlidesDocument } from "@wafflebase/slides";
import { createSlideRenderHook } from "../src/app/slides/slide-render-hook";
import { loadDeckFonts } from "../src/app/slides/deck-fonts";
import { rasterizeSvg } from "../src/app/slides/svg-rasterizer";

declare global {
  interface Window {
    __openPptx?: (url: string) => Promise<{ slides: number; notices: string[] }>;
    __comparePptxSlide?: (
      index: number,
      refUrl: string,
    ) => Promise<{ score: number; dataUrl: string }>;
  }
}

/** Diff grid width; one cell is 4 px of a 1920 px slide. */
const GRID_W = 480;
/** Per-channel difference below which a cell counts as equal. */
const TOLERANCE = 40;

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

async function image(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

function sample(img: HTMLImageElement, w: number, h: number): Uint8ClampedArray {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h).data;
}

/** True when `a` at (x, y) matches `b` there or one cell away (antialiasing). */
function matches(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  x: number,
  y: number,
  w: number,
  h: number,
): boolean {
  const i = (y * w + x) * 4;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = (ny * w + nx) * 4;
      if (
        Math.abs(a[i] - b[j]) <= TOLERANCE &&
        Math.abs(a[i + 1] - b[j + 1]) <= TOLERANCE &&
        Math.abs(a[i + 2] - b[j + 2]) <= TOLERANCE
      ) {
        return true;
      }
    }
  }
  return false;
}

window.__comparePptxSlide = async (index, refUrl) => {
  const doc = current!;
  const oursUrl = await createSlideRenderHook(() => doc).render(index);
  if (!oursUrl) throw new Error(`slide ${index + 1} did not render`);
  const [ref, ours] = await Promise.all([image(refUrl), image(oursUrl)]);
  const w = GRID_W;
  const h = Math.round((GRID_W * ref.naturalHeight) / ref.naturalWidth);
  const a = sample(ref, w, h);
  const b = sample(ours, w, h);

  const diff = new ImageData(w, h);
  let bad = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const ok = matches(a, b, x, y, w, h) && matches(b, a, x, y, w, h);
      if (!ok) bad++;
      const g = 200 + (a[i] + a[i + 1] + a[i + 2]) / 16;
      diff.data.set(ok ? [g, g, g, 255] : [220, 0, 0, 255], i);
    }
  }

  const pw = 960;
  const ph = Math.round((pw * h) / w);
  const sheet = document.createElement("canvas");
  sheet.width = pw * 2 + 8;
  sheet.height = ph + 8 + h;
  const ctx = sheet.getContext("2d")!;
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(ref, 0, 0, pw, ph);
  ctx.drawImage(ours, pw + 8, 0, pw, ph);
  ctx.putImageData(diff, 0, ph + 8);
  return {
    score: Number(((100 * bad) / (w * h)).toFixed(2)),
    dataUrl: sheet.toDataURL("image/png"),
  };
};
