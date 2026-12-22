import type { Document as DocsDocument } from '@wafflebase/docs';
import type { Element, SlidesDocument } from '@wafflebase/slides';
import type { Rasterizer } from './rasterizer';
import type { SceneImages } from './scene';
import {
  PreviewTargetError,
  boardScene,
  docsPageScene,
  slideScene,
  toSvg,
  type Region,
  type SvgScene,
} from './targets';

/**
 * Render one view of a document — a slide, a board viewport, a docs page —
 * to PNG (or SVG). The pure entry point the `/preview` route calls; see
 * docs/design/mcp-preview.md.
 */

export type PreviewType = 'slides' | 'board' | 'doc';

export interface PreviewRequest {
  format: 'png' | 'svg';
  /** Output width in px. */
  width?: number;
  /** Slides: 1-based number or slide id. */
  slide?: string;
  /** Docs: 1-based page. */
  page?: number;
  /** Board: viewport in board coordinates. */
  region?: Region;
}

export interface PreviewResult {
  type: PreviewType;
  format: 'png' | 'svg';
  mimeType: 'image/png' | 'image/svg+xml';
  /** Base64 PNG (format png with a rasterizer). */
  data?: string;
  /** The SVG (format svg, or png requested without a rasterizer). */
  svg?: string;
  width: number;
  height: number;
  label: string;
  target: Record<string, unknown>;
  approximate: true;
  notes: string[];
  renderedAt: string;
}

export const DEFAULT_WIDTH: Record<PreviewType, number> = {
  slides: 1280,
  board: 1600,
  doc: 1020,
};
export const MAX_WIDTH = 2400;
export const MIN_WIDTH = 160;

export function buildScene(
  type: PreviewType,
  content: unknown,
  req: PreviewRequest,
  images?: SceneImages,
): SvgScene {
  switch (type) {
    case 'slides':
      return slideScene(content as SlidesDocument, req.slide, images);
    case 'board':
      return boardScene(
        content as { elements?: Element[] },
        req.region,
        images,
      );
    case 'doc':
      return docsPageScene(content as DocsDocument, req.page, images);
  }
}

/**
 * Every image `src` the requested view paints, found by a dry run with no
 * images; the caller fetches those and renders again with them embedded.
 */
export function imageSources(
  type: PreviewType,
  content: unknown,
  req: PreviewRequest,
): string[] {
  const seen = new Set<string>();
  buildScene(type, content, req, {
    href: (src) => {
      seen.add(src);
      return undefined;
    },
  });
  return [...seen];
}

export function renderPreview(
  type: PreviewType,
  content: unknown,
  req: PreviewRequest,
  opts: {
    images?: SceneImages;
    rasterizer: Rasterizer | null;
    now?: Date;
  },
): PreviewResult {
  const scene = buildScene(type, content, req, opts.images);
  const width = Math.min(
    MAX_WIDTH,
    Math.max(MIN_WIDTH, Math.round(req.width ?? DEFAULT_WIDTH[type])),
  );
  const { svg, width: w, height: h } = toSvg(scene, width);
  const notes = [...scene.notes];
  const base = {
    type,
    width: w,
    height: h,
    label: scene.label,
    target: scene.target,
    approximate: true as const,
    renderedAt: (opts.now ?? new Date()).toISOString(),
  };
  if (req.format === 'png' && opts.rasterizer) {
    const png = opts.rasterizer.toPng(svg);
    return {
      ...base,
      format: 'png',
      mimeType: 'image/png',
      data: png.toString('base64'),
      notes,
    };
  }
  if (req.format === 'png') {
    notes.push(
      'PNG rasterizer is not installed on this server; returning SVG instead.',
    );
  }
  return {
    ...base,
    format: 'svg',
    mimeType: 'image/svg+xml',
    svg,
    notes,
  };
}

export { PreviewTargetError };
export type { Region };
