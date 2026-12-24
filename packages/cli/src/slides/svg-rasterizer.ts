import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { imageNaturalSize } from '@wafflebase/core/image-size';
import type { RasterizeSvg } from '@wafflebase/slides/node';

/** Past this an SVG is not a slide illustration; keep the deck's PNG. */
const MAX_SVG_BYTES = 8 * 1024 * 1024;
const MAX_SIDE = 4096;
/** Pixels of all bitmaps inside one SVG, which are decoded in full. */
const MAX_INNER_PIXELS = 64_000_000;
/** Filter steps in one SVG; each may touch every pixel. */
const MAX_FILTER_STEPS = 64;
/** Filters whose cost per pixel the file chooses freely. */
const COSTLY_FILTERS = new Set(['feTurbulence', 'feMorphology', 'feConvolveMatrix']);

/**
 * The SVG to draw, or `undefined` when it must not be.
 *
 * SECURITY: the SVG is untrusted, and unlike a browser's `<img>` resvg opens
 * a file on this machine when an `<image>` names a path. So a picture may
 * only refer to an inline bitmap. An SVG that refers to anything else is
 * refused whole, since the deck's PNG shows it as its author meant it. The
 * result is serialized from the tree that was checked, so resvg cannot read
 * the source differently.
 */
export function safeSvg(source: Uint8Array): string | undefined {
  if (source.byteLength > MAX_SVG_BYTES) return undefined;
  const text = new TextDecoder().decode(source);
  if (/<!ENTITY/i.test(text)) return undefined;
  const doc = new DOMParser({
    onError: (level, message) => {
      if (level !== 'warning') throw new Error(message);
    },
  }).parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (root?.localName !== 'svg') return undefined;

  let pixels = 0;
  let filterSteps = 0;
  for (const el of Array.from(doc.getElementsByTagName('*'))) {
    const name = el.localName ?? '';
    if (COSTLY_FILTERS.has(name)) return undefined;
    if (name.startsWith('fe') && ++filterSteps > MAX_FILTER_STEPS) return undefined;
    if (name !== 'image' && name !== 'feImage') continue;
    for (const attr of Array.from(el.attributes)) {
      // By local name: any prefix may be bound to the XLink namespace.
      if (attr.name !== 'href' && attr.localName !== 'href' && !attr.name.endsWith(':href')) continue;
      const size = inlineBitmapSize(attr.value);
      if (!size) return undefined;
      pixels += size.w * size.h;
      if (pixels > MAX_INNER_PIXELS) return undefined;
    }
  }
  return new XMLSerializer().serializeToString(root);
}

function inlineBitmapSize(href: string): { w: number; h: number } | null {
  const m = /^\s*data:image\/(?:png|jpe?g|gif|webp);base64,([A-Za-z0-9+/=\s]+)$/i.exec(href);
  return m ? imageNaturalSize(new Uint8Array(Buffer.from(m[1], 'base64'))) : null;
}

/**
 * Draw a deck's SVG picture to a PNG with `@resvg/resvg-js`, a native module
 * installed only where a prebuilt binary exists. `undefined`, or a rejection,
 * keeps the deck's own PNG.
 */
export const rasterizeSvg: RasterizeSvg = async ({ svg, width, height }) => {
  const safe = safeSvg(svg);
  if (!safe) return undefined;
  const { Resvg } = await import('@resvg/resvg-js');
  // Reading the system fonts takes longer than drawing.
  const font = { loadSystemFonts: /<(?:\w+:)?text\b/.test(safe) };
  const natural = new Resvg(safe, { font });
  const scale = Math.min(
    Math.max(width / natural.width, height / natural.height),
    MAX_SIDE / Math.max(natural.width, natural.height),
  );
  if (!(scale > 0 && Number.isFinite(scale))) return undefined;
  const png = new Resvg(safe, { font, fitTo: { mode: 'zoom', value: scale } }).render().asPng();
  return { bytes: new Uint8Array(png), mime: 'image/png' };
};
