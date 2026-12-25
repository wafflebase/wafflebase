/** Pixel comparison shared by the `compare:pptx` and `compare:docx` pages. */

/** Per-channel difference below which a cell counts as equal. */
const TOLERANCE = 40;

export async function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

function sample(img: CanvasImageSource, w: number, h: number): Uint8ClampedArray {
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

/**
 * True when `a` at (x, y) lies between the lightest and darkest value `b` has
 * within one cell. A thin stroke half a cell off spreads over two cells in
 * another shade, which {@link matches} calls different; body text is made of
 * such strokes.
 */
function withinRange(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  x: number,
  y: number,
  w: number,
  h: number,
): boolean {
  const i = (y * w + x) * 4;
  for (let c = 0; c < 3; c++) {
    let lo = 255;
    let hi = 0;
    for (let ny = Math.max(0, y - 1); ny <= Math.min(h - 1, y + 1); ny++) {
      for (let nx = Math.max(0, x - 1); nx <= Math.min(w - 1, x + 1); nx++) {
        const v = b[(ny * w + nx) * 4 + c];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    if (a[i + c] < lo - TOLERANCE || a[i + c] > hi + TOLERANCE) return false;
  }
  return true;
}

const inked = (d: Uint8ClampedArray, i: number) =>
  Math.min(d[i], d[i + 1], d[i + 2]) < 255 - TOLERANCE;

export interface Comparison {
  /** Percentage of all cells that differ. */
  score: number;
  /** Differing cells as a percentage of the cells either side painted. */
  inkScore: number;
  /** Reference | ours, with the difference map below. */
  dataUrl: string;
}

/**
 * Compare two pictures of the same page on a `w` x `h` grid of cells. `text`
 * pages use {@link withinRange}, others {@link matches}.
 */
export function compareImages(
  ref: CanvasImageSource,
  ours: CanvasImageSource,
  w: number,
  h: number,
  { text = false } = {},
): Comparison {
  const same = text ? withinRange : matches;
  const a = sample(ref, w, h);
  const b = sample(ours, w, h);
  const diff = new ImageData(w, h);
  let bad = 0;
  let ink = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const ok = same(a, b, x, y, w, h) && same(b, a, x, y, w, h);
      if (!ok) bad++;
      if (!ok || inked(a, i) || inked(b, i)) ink++;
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
    inkScore: ink ? Number(((100 * bad) / ink).toFixed(2)) : 0,
    dataUrl: sheet.toDataURL("image/png"),
  };
}
