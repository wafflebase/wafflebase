import { isBoxAnchor } from '../../model/effects.js';
import type { DropShadow, Effects, Glow, InnerShadow } from '../../model/element.js';
import { pxToEmu } from './units.js';
import { colorChildXml, colorFromStringOrTheme } from './color.js';

/** Radians → OOXML 60000ths of a degree, in `[0, 360)` for a direction. */
const angle60k = (rad: number): number => Math.round(rad * (180 / Math.PI) * 60_000);
const direction = (rad: number): number =>
  Math.round(((((rad * 180) / Math.PI) % 360) + 360) % 360 * 60_000);

/**
 * Opacity is stored as [0,1], the model's alpha unit too; `colorChildXml`
 * scales it to OOXML 100000ths.
 */
const tint = ({ color, opacity }: Pick<Glow, 'color' | 'opacity'>): string =>
  colorChildXml({ ...colorFromStringOrTheme(color), alpha: opacity });

const shadeAttrs = (s: InnerShadow): string =>
  `blurRad="${pxToEmu(s.blur)}" dist="${pxToEmu(s.distance)}" dir="${direction(s.angle)}"`;

function shadowXml(s: DropShadow): string {
  const numbers: Array<[string, number | undefined]> = [
    ['sx', s.scaleX === undefined ? undefined : Math.round(s.scaleX * 100_000)],
    ['sy', s.scaleY === undefined ? undefined : Math.round(s.scaleY * 100_000)],
    ['kx', s.skewX === undefined ? undefined : angle60k(s.skewX)],
    ['ky', s.skewY === undefined ? undefined : angle60k(s.skewY)],
  ];
  const attrs = numbers.map(([name, v]) => (Number.isFinite(v) ? ` ${name}="${v}"` : '')).join('');
  const align = isBoxAnchor(s.align) ? ` algn="${s.align}"` : '';
  const turn = s.rotWithShape === false ? ' rotWithShape="0"' : '';
  return `<a:outerShdw ${shadeAttrs(s)}${attrs}${align}${turn}>${tint(s)}</a:outerShdw>`;
}

/**
 * Serialize paint-time effects to `<a:effectLst>`, in the order
 * `CT_EffectList` declares. Returns an empty string when there are none.
 */
export function effectsToXml(e: Effects | undefined): string {
  if (!e) return '';
  const parts: string[] = [];
  if (e.glow) parts.push(`<a:glow rad="${pxToEmu(e.glow.radius)}">${tint(e.glow)}</a:glow>`);
  if (e.innerShadow) parts.push(`<a:innerShdw ${shadeAttrs(e.innerShadow)}>${tint(e.innerShadow)}</a:innerShdw>`);
  if (e.shadow) parts.push(shadowXml(e.shadow));
  if (e.reflection) {
    const r = e.reflection;
    // `endPos` (thousandths-of-percent) maps to `Reflection.size` in the
    // importer (`parseReflection` reads `endPos`, not `endA`). Emitting
    // only `endA` caused the size to always round-trip as 1 (the absent-
    // `endPos` default). Fix: emit `endPos` so the size survives.
    parts.push(
      `<a:reflection blurRad="0" stA="${Math.round(r.opacity * 100_000)}" endA="0"` +
      ` endPos="${Math.round(r.size * 100_000)}" dist="${pxToEmu(r.distance)}"/>`,
    );
  }
  if (e.softEdge) parts.push(`<a:softEdge rad="${pxToEmu(e.softEdge.radius)}"/>`);
  return parts.length > 0 ? `<a:effectLst>${parts.join('')}</a:effectLst>` : '';
}
