import type { TextEffects } from '@wafflebase/docs';
import type { ColorScheme, PaintedColor } from '../../model/theme';
import { parseColorFromContainer, type ClrMap } from './color';
import { effectElements, parseReflection } from './effects';
import { parsePatternFill } from './paint-blend';
import type { ImportReport } from './report';
import { parseGradientFill, toPaintedColor } from './shape';
import { attrInt, child } from './xml';

export interface RunPaintContext {
  clrMap?: ClrMap;
  /** Deck palette, to average a gradient in. */
  themeColors?: ColorScheme;
  report: ImportReport;
}

const EMU_PER_PT = 12_700;
const NO_MAP: ClrMap = new Map();

/**
 * The fill of `host` (a run's `<a:rPr>` or its `<a:ln>`): a color, or one
 * standing for a gradient or pattern. A picture has to be uploaded first, which
 * is up to the caller.
 */
export function parseRunFill(host: Element, ctx: RunPaintContext): PaintedColor | undefined {
  const solid = child(host, 'solidFill');
  if (solid) return parseColorFromContainer(solid, ctx.clrMap);
  const grad = child(host, 'gradFill');
  const gradient = grad && parseGradientFill(grad, ctx.clrMap ?? NO_MAP);
  if (gradient) return toPaintedColor(gradient, ctx);
  const patt = child(host, 'pattFill');
  const pattern = patt && parsePatternFill(patt, ctx.clrMap ?? NO_MAP, ctx.themeColors);
  if (pattern && !pattern.paint) ctx.report.textApproximated += 1;
  return pattern;
}

/**
 * `<a:ln>`, `<a:noFill>` and `<a:effectLst>` (or `<a:effectDag>`) of a run.
 * Effects we do not paint are counted.
 */
export function parseTextEffects(rPr: Element, ctx: RunPaintContext): TextEffects | undefined {
  const effects: TextEffects = {};
  if (child(rPr, 'noFill')) effects.hollow = true;

  const ln = child(rPr, 'ln');
  const lineFill = ln && parseRunFill(ln, ctx);
  if (ln && lineFill) {
    // PowerPoint writes `w` on every line it draws; 9525 is its thinnest preset.
    effects.outline = { color: lineFill, width: (attrInt(ln, 'w') ?? 9525) / EMU_PER_PT };
  }

  // Not in the schema, which gives lines no picture.
  if (ln && child(ln, 'blipFill')) ctx.report.textApproximated += 1;

  const list = child(rPr, 'effectLst') ?? child(rPr, 'effectDag');
  for (const effect of list ? effectElements(list) : []) {
    const color = parseColorFromContainer(effect, ctx.clrMap);
    if ((effect.localName === 'outerShdw' || effect.localName === 'innerShdw') && color) {
      const dist = (attrInt(effect, 'dist') ?? 0) / EMU_PER_PT;
      const dir = ((attrInt(effect, 'dir') ?? 0) / 60_000 / 180) * Math.PI;
      effects[effect.localName === 'innerShdw' ? 'innerShadow' : 'shadow'] = {
        color,
        blur: (attrInt(effect, 'blurRad') ?? 0) / EMU_PER_PT,
        dx: dist * Math.cos(dir),
        dy: dist * Math.sin(dir),
      };
    } else if (effect.localName === 'glow' && color) {
      effects.glow = { color, radius: (attrInt(effect, 'rad') ?? 0) / EMU_PER_PT };
    } else if (effect.localName === 'reflection') {
      // It turns with the text, as ours does: each line has its own.
      const { rotWithShape: _, ...reflection } = parseReflection(effect, { sx: 1 / EMU_PER_PT, sy: 1 / EMU_PER_PT });
      effects.reflection = reflection;
    } else if (effect.localName === 'softEdge') {
      const radius = (attrInt(effect, 'rad') ?? 0) / EMU_PER_PT;
      if (radius > 0) effects.softEdge = { radius };
    } else {
      ctx.report.textApproximated += 1;
    }
  }
  return Object.keys(effects).length > 0 ? effects : undefined;
}
