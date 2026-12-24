import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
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

/** Long enough for any slide illustration on a slow machine. */
const DRAW_TIMEOUT_MS = 20_000;

/** Run by `node -e`; stdin is the SVG, stdout the PNG. */
const DRAW = `
const [resvg, width, height, maxSide] = process.argv.slice(1);
const { Resvg } = require(resvg);
const svg = require('node:fs').readFileSync(0, 'utf8');
// Reading the system fonts takes longer than drawing.
const font = { loadSystemFonts: /<(?:\\w+:)?text\\b/.test(svg) };
const natural = new Resvg(svg, { font });
const scale = Math.min(
  Math.max(width / natural.width, height / natural.height),
  maxSide / Math.max(natural.width, natural.height),
);
if (scale > 0 && Number.isFinite(scale)) {
  process.stdout.write(new Resvg(svg, { font, fitTo: { mode: 'zoom', value: scale } }).render().asPng());
}
`;

/**
 * Draws a deck's SVG pictures to PNG with `@resvg/resvg-js`, a native module
 * installed only where a prebuilt binary exists. `undefined`, or a rejection,
 * keeps the deck's own PNG.
 *
 * SECURITY: {@link safeSvg} cannot bound the time an SVG takes, since a small
 * one may reuse a filter or a mask any number of times, and native code cannot
 * be interrupted. So each is drawn in a process of its own that is killed when
 * it is late, and after one was, the rest of the import is not drawn.
 */
export function createSvgRasterizer(timeout = DRAW_TIMEOUT_MS): RasterizeSvg {
  let late = false;
  return async ({ svg, width, height }) => {
    const safe = late ? undefined : safeSvg(svg);
    if (!safe) return undefined;
    const resvg = createRequire(import.meta.url).resolve('@resvg/resvg-js');
    const png = await new Promise<Buffer>((resolve, reject) => {
      const child = execFile(
        process.execPath,
        ['-e', DRAW, resvg, String(width), String(height), String(MAX_SIDE)],
        { encoding: 'buffer', timeout, killSignal: 'SIGKILL', maxBuffer: 5 * MAX_SIDE * MAX_SIDE },
        (error, stdout) => {
          if (error?.killed) late = true;
          if (error) reject(error);
          else resolve(stdout);
        },
      );
      // A process that failed early is reported above, not by its closed pipe.
      child.stdin!.on('error', () => {}).end(safe);
    });
    return png.length > 0 ? { bytes: new Uint8Array(png), mime: 'image/png' } : undefined;
  };
}
