import { checkedEffects } from '../../model/effects.js';
import type { DropShadow, Effects, Glow, InnerShadow } from '../../model/element.js';
import type { ThemeColor } from '../../model/theme.js';
import type { Bevel, SphereAngles, ThreeD } from '../../model/three-d.js';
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
  const { scaleX = 1, scaleY = 1, skewX = 0, skewY = 0 } = s;
  const numbers: Array<[name: string, value: number, absent: number]> = [
    ['sx', Math.round(scaleX * 100_000), 100_000],
    ['sy', Math.round(scaleY * 100_000), 100_000],
    ['kx', angle60k(skewX), 0],
    ['ky', angle60k(skewY), 0],
  ];
  const attrs = numbers.map(([name, v, absent]) => (v !== absent ? ` ${name}="${v}"` : '')).join('');
  const align = s.align && s.align !== 'b' ? ` algn="${s.align}"` : '';
  const turn = s.rotWithShape === false ? ' rotWithShape="0"' : '';
  return `<a:outerShdw ${shadeAttrs(s)}${attrs}${align}${turn}>${tint(s)}</a:outerShdw>`;
}

const anglesXml = (rot: SphereAngles | undefined): string =>
  rot ? `<a:rot lat="${direction(rot.lat)}" lon="${direction(rot.lon)}" rev="${direction(rot.rev)}"/>` : '';

function sceneXml({ camera, light }: NonNullable<ThreeD['scene']>): string {
  const fov = camera.fov === undefined ? '' : ` fov="${angle60k(camera.fov)}"`;
  const zoom = camera.zoom === undefined ? '' : ` zoom="${Math.round(camera.zoom * 100_000)}"`;
  return (
    `<a:scene3d><a:camera prst="${camera.preset}"${fov}${zoom}>${anglesXml(camera.rot)}</a:camera>` +
    `<a:lightRig rig="${light.rig}" dir="${light.dir}">${anglesXml(light.rot)}</a:lightRig></a:scene3d>`
  );
}

function solidXml(s: NonNullable<ThreeD['shape']>): string {
  const lengths = [['z', s.z], ['extrusionH', s.depth], ['contourW', s.contour]] as const;
  const attrs = lengths.map(([name, v]) => (v ? ` ${name}="${pxToEmu(v)}"` : '')).join('');
  const bevel = (name: string, b: Bevel | undefined) =>
    b ? `<a:${name} w="${pxToEmu(b.w)}" h="${pxToEmu(b.h)}" prst="${b.preset}"/>` : '';
  const color = (name: string, c: ThemeColor | undefined) => (c ? `<a:${name}>${colorChildXml(c)}</a:${name}>` : '');
  return (
    `<a:sp3d${attrs}${s.material ? ` prstMaterial="${s.material}"` : ''}>` +
    bevel('bevelT', s.bevelTop) + bevel('bevelB', s.bevelBottom) +
    color('extrusionClr', s.depthColor) + color('contourClr', s.contourColor) +
    `</a:sp3d>`
  );
}

/**
 * Serialize effects to `<a:effectLst>`, in the order `CT_EffectList` declares,
 * and the `<a:scene3d>` and `<a:sp3d>` that follow it. A group has no `sp3d`.
 * Returns an empty string when there are none.
 */
export function effectsToXml(effects: Effects | undefined, { group = false } = {}): string {
  const e = checkedEffects(effects);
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
  const { scene, shape } = e.threeD ?? {};
  return (
    (parts.length > 0 ? `<a:effectLst>${parts.join('')}</a:effectLst>` : '') +
    (scene ? sceneXml(scene) : '') +
    (shape && !group ? solidXml(shape) : '')
  );
}
