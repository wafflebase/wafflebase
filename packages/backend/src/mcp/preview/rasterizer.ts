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
 * Noto fonts for symbols from `@expo-google-fonts`, then the system fonts.
 *
 * Rendering never runs on the event loop: `renderAsync` does the work on the
 * libuv threadpool, and a process-wide gate lets at most
 * {@link MAX_CONCURRENT_RENDERS} renders hold threadpool threads at once
 * (the pool, 4 threads by default, is shared with fs, dns and crypto).
 * Up to {@link MAX_QUEUED_RENDERS} more wait their turn; past that a render
 * is refused with {@link RasterizerBusyError}, which the route answers 503.
 */
export interface Rasterizer {
  /** Render `svg` to PNG bytes at its own width/height attributes. */
  toPng(svg: string): Promise<Buffer>;
  /** Font files registered (for the response's notes). */
  readonly fonts: string[];
}

/** Renders running at once, process-wide. */
export const MAX_CONCURRENT_RENDERS = 2;
/** Renders waiting for a slot before further ones are refused. */
export const MAX_QUEUED_RENDERS = 8;

/** The rasterizer is saturated; the caller should retry shortly. */
export class RasterizerBusyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RasterizerBusyError';
  }
}

/**
 * A concurrency gate: `run(task)` starts `task` when fewer than `limit`
 * tasks are running, queues it (FIFO) when at most `maxQueued` are already
 * waiting, and otherwise rejects with {@link RasterizerBusyError}.
 */
export function createRenderGate(
  limit: number,
  maxQueued: number,
): <T>(task: () => Promise<T>) => Promise<T> {
  let active = 0;
  const waiting: Array<() => void> = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active < limit) {
      active++;
    } else if (waiting.length < maxQueued) {
      // The finishing task hands its slot over, so `active` stays put.
      await new Promise<void>((resolve) => waiting.push(resolve));
    } else {
      throw new RasterizerBusyError(
        'The preview renderer is busy; retry in a few seconds.',
      );
    }
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

interface ResvgOptions {
  font?: {
    fontFiles?: string[];
    loadSystemFonts?: boolean;
    defaultFontFamily?: string;
    sansSerifFamily?: string;
  };
}

type RenderAsync = (
  svg: string,
  options: ResvgOptions,
) => Promise<{ asPng(): Buffer }>;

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
  // The docs engine's `SYMBOL_FONTS`. resvg looks through every font for a
  // character the named ones lack, so they need no mention in the SVG.
  for (const [name, file] of [
    ['noto-sans-symbols-2', 'NotoSansSymbols2'],
    ['noto-sans-symbols', 'NotoSansSymbols'],
    ['noto-sans-math', 'NotoSansMath'],
  ]) {
    try {
      files.push(load.resolve(`@expo-google-fonts/${name}/400Regular/${file}_400Regular.ttf`));
    } catch {
      // As above.
    }
  }
  return [...new Set(files)];
}

let cached: Rasterizer | null | undefined;
const gate = createRenderGate(MAX_CONCURRENT_RENDERS, MAX_QUEUED_RENDERS);

/** The resvg rasterizer, or null when `@resvg/resvg-js` is not installed. */
export function loadRasterizer(): Rasterizer | null {
  if (cached !== undefined) return cached;
  let renderAsync: RenderAsync;
  try {
    renderAsync = (load('@resvg/resvg-js') as { renderAsync: RenderAsync })
      .renderAsync;
  } catch {
    cached = null;
    return cached;
  }
  const fonts = fontFiles();
  const family = fonts.some((f) => /pretendard/i.test(f))
    ? 'Pretendard'
    : undefined;
  const options: ResvgOptions = {
    font: {
      fontFiles: fonts,
      loadSystemFonts: true,
      ...(family ? { defaultFontFamily: family, sansSerifFamily: family } : {}),
    },
  };
  cached = {
    fonts,
    toPng: (svg) => gate(async () => (await renderAsync(svg, options)).asPng()),
  };
  return cached;
}
