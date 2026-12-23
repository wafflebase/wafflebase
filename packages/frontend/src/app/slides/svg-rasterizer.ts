import type { RasterizeSvg } from "@wafflebase/slides";

/** Past this an SVG is not a slide illustration; keep the deck's PNG. */
const MAX_SVG_BYTES = 8 * 1024 * 1024;
const MAX_SIDE = 4096;

/** CSS px per unit of an SVG length. Relative units have no fixed size. */
const PX_PER_UNIT: Record<string, number> = {
  "": 1,
  px: 1,
  pt: 96 / 72,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
};

function lengthPx(value: string | null): number | undefined {
  const m = /^\s*([\d.]+(?:e[+-]?\d+)?)\s*([a-z]*)\s*$/i.exec(value ?? "");
  const px = m ? Number(m[1]) * (PX_PER_UNIT[m[2].toLowerCase()] ?? NaN) : NaN;
  return px > 0 && Number.isFinite(px) ? px : undefined;
}

/**
 * Rewrite the root's size so the SVG covers `width` x `height` px at its own
 * aspect ratio. Browsers rasterize an `<img>` at the size the file declares,
 * and fall back to 300x150 (or nothing, in Firefox) when it declares none.
 * `undefined` when the text is not an SVG or has no usable size.
 */
export function sizeSvg(
  text: string,
  width: number,
  height: number,
): { text: string; width: number; height: number } | undefined {
  // An inert document: nothing in it runs or loads.
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const root = doc.documentElement;
  if (root.localName !== "svg" || doc.querySelector("parsererror")) return undefined;

  const box = (root.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const hasBox = box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0;
  let w = lengthPx(root.getAttribute("width"));
  let h = lengthPx(root.getAttribute("height"));
  if (w && h) {
    // Without a viewBox a new size would crop the drawing, not scale it.
    if (!hasBox) root.setAttribute("viewBox", `0 0 ${w} ${h}`);
  } else if (hasBox) {
    [, , w, h] = box;
  } else {
    return undefined;
  }

  const scale = Math.min(Math.max(width / w, height / h), MAX_SIDE / Math.max(w, h));
  const outW = Math.max(1, Math.round(w * scale));
  const outH = Math.max(1, Math.round(h * scale));
  root.setAttribute("width", String(outW));
  root.setAttribute("height", String(outH));
  return { text: new XMLSerializer().serializeToString(doc), width: outW, height: outH };
}

/**
 * Draw a deck's SVG picture to a PNG. The SVG is untrusted, so it is only
 * ever loaded through an `<img>`, where scripts do not run and external
 * references are not fetched; the file itself is never uploaded or put in
 * the page. Rejects or returns `undefined` when it cannot be drawn.
 */
export const rasterizeSvg: RasterizeSvg = async ({ svg, width, height }) => {
  if (svg.byteLength > MAX_SVG_BYTES) return undefined;
  const sized = sizeSvg(new TextDecoder().decode(svg), width, height);
  if (!sized) return undefined;

  const url = URL.createObjectURL(new Blob([sized.text], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("the browser could not load the SVG"));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = sized.width;
    canvas.height = sized.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;
    ctx.drawImage(img, 0, 0, sized.width, sized.height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    return png
      ? { bytes: new Uint8Array(await png.arrayBuffer()), mime: "image/png" }
      : undefined;
  } finally {
    URL.revokeObjectURL(url);
  }
};
