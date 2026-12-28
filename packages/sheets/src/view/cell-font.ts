import type { CellStyle } from '../model/core/types';
import {
  DefaultCellFontFamily,
  DefaultCellFontSize,
  normalizeCellFontFamily,
  normalizeCellFontSize,
} from '../model/core/cell-font';
import { CellFontSize } from './layout';

/**
 * Turns a stored family into the CSS font list to draw it with. The host sets
 * it (`setCellFontResolver`), so that sheets use the substitutes and the web
 * font loading of docs without depending on that engine.
 */
export type CellFontResolver = (family: string) => string;

const quoteFamily: CellFontResolver = (family) =>
  `"${family}", Arial, sans-serif`;

let resolveFamily = quoteFamily;
const familyStacks = new Map<string, string>();
/** Canvas font strings by family, then by size and weight. */
const canvasFonts = new Map<string, Map<number, string>>();

/** Sets how families are resolved, for every sheet on the page. */
export function setCellFontResolver(resolve?: CellFontResolver): void {
  resolveFamily = resolve ?? quoteFamily;
  familyStacks.clear();
  canvasFonts.clear();
}

/** Text size in unzoomed px. The default size is exactly `CellFontSize`. */
export function cellFontSizePx(style?: CellStyle): number {
  if (style?.fs === undefined) return CellFontSize;
  const points = normalizeCellFontSize(style.fs);
  return points === undefined
    ? CellFontSize
    : (points * CellFontSize) / DefaultCellFontSize;
}

/** The CSS font list of a cell, or undefined for the default font. */
export function cellFontStack(style?: CellStyle): string | undefined {
  if (!style?.ff) return undefined;
  const cached = familyStacks.get(style.ff);
  if (cached !== undefined) return cached || undefined;

  const family = normalizeCellFontFamily(style.ff);
  const stack =
    family === undefined || family === DefaultCellFontFamily
      ? ''
      : resolveFamily(family);
  familyStacks.set(style.ff, stack);
  return stack || undefined;
}

/** The canvas `font` of a cell. Built once per combination. */
export function cellCanvasFont(style?: CellStyle): string {
  const size = cellFontSizePx(style);
  const stack = cellFontStack(style) ?? 'Arial';
  let bySize = canvasFonts.get(stack);
  if (!bySize) canvasFonts.set(stack, (bySize = new Map()));

  const key = size * 4 + (style?.b ? 2 : 0) + (style?.i ? 1 : 0);
  let font = bySize.get(key);
  if (font === undefined) {
    font = `${style?.b ? 'bold ' : ''}${style?.i ? 'italic ' : ''}${size}px ${stack}`;
    bySize.set(key, font);
  }
  return font;
}
