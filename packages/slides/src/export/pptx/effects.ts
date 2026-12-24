import { checkedEffects } from '../../model/effects.js';
import type { DropShadow, Effects, Glow, InnerShadow, Reflection } from '../../model/element.js';
import { readThreeD } from '../../model/three-d.js';
import type { ThemeColor } from '../../model/theme.js';
import type { Backdrop, Bevel, SphereAngles, ThreeD } from '../../model/three-d.js';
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

const lightXml = ({ rig, dir, rot }: NonNullable<ThreeD['scene']>['light']): string =>
  `<a:lightRig rig="${rig}" dir="${dir}">${anglesXml(rot)}</a:lightRig>`;

const anglesXml = (rot: SphereAngles | undefined): string =>
  rot ? `<a:rot lat="${direction(rot.lat)}" lon="${direction(rot.lon)}" rev="${direction(rot.rev)}"/>` : '';

function backdropXml({ anchor, norm, up }: Backdrop): string {
  const [x, y, z] = anchor.map(pxToEmu);
  const vector = (name: string, v: readonly number[]) => {
    const [dx, dy, dz] = v.map(Math.round);
    return `<a:${name} dx="${dx}" dy="${dy}" dz="${dz}"/>`;
  };
  return `<a:backdrop><a:anchor x="${x}" y="${y}" z="${z}"/>${vector('norm', norm)}${vector('up', up)}</a:backdrop>`;
}

function sceneXml({ camera, light, backdrop }: NonNullable<ThreeD['scene']>): string {
  const fov = camera.fov === undefined ? '' : ` fov="${angle60k(camera.fov)}"`;
  const zoom = camera.zoom === undefined ? '' : ` zoom="${Math.round(camera.zoom * 100_000)}"`;
  return (
    `<a:scene3d><a:camera prst="${camera.preset}"${fov}${zoom}>${anglesXml(camera.rot)}</a:camera>` +
    lightXml(light) +
    (backdrop ? backdropXml(backdrop) : '') + `</a:scene3d>`
  );
}

const bevelXml = (name: string, b: Bevel | undefined): string =>
  b ? `<a:${name} w="${pxToEmu(b.w)}" h="${pxToEmu(b.h)}" prst="${b.preset}"/>` : '';

function solidXml(s: NonNullable<ThreeD['shape']>): string {
  const lengths = [['z', s.z], ['extrusionH', s.depth], ['contourW', s.contour]] as const;
  const attrs = lengths.map(([name, v]) => (v ? ` ${name}="${pxToEmu(v)}"` : '')).join('');
  const color = (name: string, c: ThemeColor | undefined) => (c ? `<a:${name}>${colorChildXml(c)}</a:${name}>` : '');
  return (
    `<a:sp3d${attrs}${s.material ? ` prstMaterial="${s.material}"` : ''}>` +
    bevelXml('bevelT', s.bevelTop) + bevelXml('bevelB', s.bevelBottom) +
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
    parts.push(reflectionXml(e.reflection, pxToEmu));
  }
  if (e.softEdge) parts.push(`<a:softEdge rad="${pxToEmu(e.softEdge.radius)}"/>`);
  return (parts.length > 0 ? `<a:effectLst>${parts.join('')}</a:effectLst>` : '') + threeDXml(e.threeD, group);
}

/**
 * `<a:reflection>`, its lengths through `toEmu`. What a plain one leaves out has
 * other defaults in the schema: no mirroring, and moved to the right.
 */
export function reflectionXml(r: Reflection, toEmu: (length: number) => number): string {
  const share = (v: number) => Math.round(v * 100_000);
  const at: Array<[string, string | number | undefined]> = [
    ['blurRad', toEmu(r.blur ?? 0)],
    ['stA', share(r.opacity)],
    ['stPos', r.start && share(r.start)],
    ['endA', share(r.endOpacity ?? 0)],
    // Not `endA`: the length of the reflection.
    ['endPos', share(r.size)],
    ['dist', toEmu(r.distance)],
    ['dir', direction(r.angle ?? Math.PI / 2)],
    ['fadeDir', r.fadeAngle === undefined ? undefined : direction(r.fadeAngle)],
    ['sx', r.scaleX === undefined ? undefined : share(r.scaleX)],
    ['sy', share(r.scaleY ?? -1)],
    ['kx', r.skewX && angle60k(r.skewX)],
    ['ky', r.skewY && angle60k(r.skewY)],
    ['algn', r.align ?? 'bl'],
    ['rotWithShape', r.rotWithShape === false ? 0 : 1],
  ];
  return `<a:reflection ${at.filter(([, v]) => v !== undefined).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`;
}

/** The `<a:scene3d>` and `<a:sp3d>` or `<a:flatTx>` of checked settings. */
export function threeDXml({ scene, shape, flat }: ThreeD = {}, group = false): string {
  return (scene ? sceneXml(scene) : '') + (group ? '' : shape ? solidXml(shape) : flat ? flatXml(flat) : '');
}

const flatXml = ({ z }: NonNullable<ThreeD['flat']>): string => `<a:flatTx${z ? ` z="${pxToEmu(z)}"` : ''}/>`;

/** `<a:cell3D>` of a table cell, which has a bevel and a light, no camera. */
export function cellThreeDXml(value: unknown): string {
  const { scene, shape } = readThreeD(value) ?? {};
  const b = shape?.bevelTop;
  if (!b) return '';
  const { light } = scene ?? {};
  return (
    `<a:cell3D${shape.material ? ` prstMaterial="${shape.material}"` : ''}>${bevelXml('bevel', b)}` +
    (light ? lightXml(light) : '') + `</a:cell3D>`
  );
}
