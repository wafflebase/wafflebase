import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';

/**
 * SVG → PNG for the preview renderer (docs/design/mcp-preview.md).
 *
 * The rasterizer is `@resvg/resvg-js` (Rust resvg, prebuilt native
 * binaries, no system Cairo/Skia). It is loaded lazily and optionally: when
 * the package is not installed the preview falls back to returning the SVG
 * itself, so everything up to the SVG stays testable without it.
 *
 * Fonts: resvg reads TTF/OTF only (no WOFF2). Korean needs a CJK font, so
 * the loader registers, in order: files in `PREVIEW_FONT_DIR`, then the
 * Pretendard OTFs of the `pretendard` npm package when it resolves, then
 * the system fonts.
 */
export interface Rasterizer {
  /** Render `svg` to PNG bytes at its own width/height attributes. */
  toPng(svg: string): Buffer;
  /** Font files registered (for the response's notes). */
  readonly fonts: string[];
}

type ResvgCtor = new (
  svg: string,
  options: {
    font?: {
      fontFiles?: string[];
      loadSystemFonts?: boolean;
      defaultFontFamily?: string;
      sansSerifFamily?: string;
    };
    background?: string;
    imageRendering?: number;
    shapeRendering?: number;
    textRendering?: number;
  },
) => { render(): { asPng(): Buffer } };

const load = createRequire(__filename);

function fontFiles(): string[] {
  const files: string[] = [];
  const dir = process.env.PREVIEW_FONT_DIR;
  if (dir && existsSync(dir)) {
    for (const name of readdirSync(dir)) {
      if (/\.(ttf|otf|ttc)$/i.test(name)) files.push(path.join(dir, name));
    }
  }
  for (const weight of ['Regular', 'Bold']) {
    try {
      files.push(
        load.resolve(`pretendard/dist/public/static/Pretendard-${weight}.otf`),
      );
    } catch {
      // Not installed: system fonts are the fallback.
    }
  }
  return [...new Set(files)];
}

let cached: Rasterizer | null | undefined;

/** The resvg rasterizer, or null when `@resvg/resvg-js` is not installed. */
export function loadRasterizer(): Rasterizer | null {
  if (cached !== undefined) return cached;
  let Resvg: ResvgCtor;
  try {
    Resvg = (load('@resvg/resvg-js') as { Resvg: ResvgCtor }).Resvg;
  } catch {
    cached = null;
    return cached;
  }
  const fonts = fontFiles();
  const family = fonts.some((f) => /pretendard/i.test(f))
    ? 'Pretendard'
    : undefined;
  cached = {
    fonts,
    toPng(svg: string): Buffer {
      return new Resvg(svg, {
        font: {
          fontFiles: fonts,
          loadSystemFonts: true,
          ...(family
            ? { defaultFontFamily: family, sansSerifFamily: family }
            : {}),
        },
      })
        .render()
        .asPng();
    },
  };
  return cached;
}
