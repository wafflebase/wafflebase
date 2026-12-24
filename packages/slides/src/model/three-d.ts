import type { ThemeColor } from './theme';
import { isColor } from './paint';

/**
 * Bevels, depth and the camera of an imported element, as values this module
 * knows. `three-d-bake.ts` turns them into light; a PPTX export gives them back.
 */
export type ThreeD = {
  /** ↔ `<a:scene3d>`, which has both or is not there. */
  scene?: {
    camera: { preset: string; fov?: number; zoom?: number; rot?: SphereAngles };
    light: { rig: string; dir: string; rot?: SphereAngles };
    /** The plane that shadows fall on ↔ `<a:backdrop>`. Kept, not drawn. */
    backdrop?: Backdrop;
  };
  /** ↔ `<a:sp3d>`. Lengths in px. */
  shape?: {
    bevelTop?: Bevel;
    bevelBottom?: Bevel;
    /** Height above the slide ↔ `z`. */
    z?: number;
    depth?: number;
    depthColor?: ThemeColor;
    contour?: number;
    contourColor?: ThemeColor;
    material?: string;
  };
  /**
   * Of a text: it faces the viewer, `z` px above the scene, where a 3-D group
   * turns its shape ↔ `<a:flatTx>`. In place of `shape`.
   */
  flat?: { z: number };
};

type Vector = readonly [x: number, y: number, z: number];
/** `anchor` in px; `norm` and `up` are directions of any length. */
export type Backdrop = { anchor: Vector; norm: Vector; up: Vector };

/** Latitude, longitude and revolution in radians ↔ `CT_SphereCoords`. */
export type SphereAngles = { lat: number; lon: number; rev: number };
export type Bevel = { w: number; h: number; preset: string };

// The enumerations of ECMA-376 Part 1, 20.1.10 (`dml-main.xsd`). A file with
// any other value is one PowerPoint offers to repair.
const words = (list: string) => new Set(list.trim().split(/\s+/));

const CAMERAS = words(`
  legacyObliqueTopLeft legacyObliqueTop legacyObliqueTopRight legacyObliqueLeft legacyObliqueFront
  legacyObliqueRight legacyObliqueBottomLeft legacyObliqueBottom legacyObliqueBottomRight
  legacyPerspectiveTopLeft legacyPerspectiveTop legacyPerspectiveTopRight legacyPerspectiveLeft
  legacyPerspectiveFront legacyPerspectiveRight legacyPerspectiveBottomLeft legacyPerspectiveBottom
  legacyPerspectiveBottomRight orthographicFront isometricTopUp isometricTopDown isometricBottomUp
  isometricBottomDown isometricLeftUp isometricLeftDown isometricRightUp isometricRightDown
  isometricOffAxis1Left isometricOffAxis1Right isometricOffAxis1Top isometricOffAxis2Left
  isometricOffAxis2Right isometricOffAxis2Top isometricOffAxis3Left isometricOffAxis3Right
  isometricOffAxis3Bottom isometricOffAxis4Left isometricOffAxis4Right isometricOffAxis4Bottom
  obliqueTopLeft obliqueTop obliqueTopRight obliqueLeft obliqueRight obliqueBottomLeft obliqueBottom
  obliqueBottomRight perspectiveFront perspectiveLeft perspectiveRight perspectiveAbove
  perspectiveBelow perspectiveAboveLeftFacing perspectiveAboveRightFacing
  perspectiveContrastingLeftFacing perspectiveContrastingRightFacing perspectiveHeroicLeftFacing
  perspectiveHeroicRightFacing perspectiveHeroicExtremeLeftFacing perspectiveHeroicExtremeRightFacing
  perspectiveRelaxed perspectiveRelaxedModerately`);
const RIGS = words(`
  legacyFlat1 legacyFlat2 legacyFlat3 legacyFlat4 legacyNormal1 legacyNormal2 legacyNormal3
  legacyNormal4 legacyHarsh1 legacyHarsh2 legacyHarsh3 legacyHarsh4 threePt balanced soft harsh flood
  contrasting morning sunrise sunset chilly freezing flat twoPt glow brightRoom`);
const DIRECTIONS = words('tl t tr l r bl b br');
const BEVELS = words(`
  relaxedInset circle slope cross angle softRound convex coolSlant divot riblet hardEdge artDeco`);
const MATERIALS = words(`
  legacyMatte legacyPlastic legacyMetal legacyWireframe matte plastic metal warmMatte
  translucentPowder powder dkEdge softEdge clear flat softmetal`);

/** Longer than any slide, as for the other effects. */
const MAX_LENGTH = 2000;
/** Ten times: no camera comes closer than that. */
const MAX_ZOOM = 10;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const between = (v: unknown, lo: number, hi: number): number | undefined =>
  finite(v) ? Math.max(lo, Math.min(hi, v)) : undefined;
const length = (v: unknown): number | undefined => between(v, 0, MAX_LENGTH) || undefined;
const known = (list: ReadonlySet<string>, v: unknown): string | undefined =>
  list.has(v as string) ? (v as string) : undefined;
const color = (v: unknown): ThemeColor | undefined => (isColor(v) ? v : undefined);
/** Any stored value as an object to read fields of. */
const fields = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;

/** `o` without its `undefined` fields, or `undefined` when no others are left. */
function present<T extends object>(o: T): T | undefined {
  const kept = Object.entries(o).filter(([, v]) => v !== undefined);
  return kept.length > 0 ? (Object.fromEntries(kept) as T) : undefined;
}

function readAngles(value: unknown): SphereAngles | undefined {
  const { lat, lon, rev } = fields(value);
  return finite(lat) && finite(lon) && finite(rev) ? { lat, lon, rev } : undefined;
}

function readBevel(value: unknown): Bevel | undefined {
  const b = fields(value);
  const [w, h] = [length(b.w), length(b.h)];
  return w && h ? { w, h, preset: known(BEVELS, b.preset) ?? 'circle' } : undefined;
}

function readVector(value: unknown, most: number): Vector | undefined {
  if (!Array.isArray(value)) return undefined;
  const [x, y, z] = value.map((v) => between(v, -most, most));
  return x !== undefined && y !== undefined && z !== undefined ? [x, y, z] : undefined;
}

function readScene(value: unknown): ThreeD['scene'] {
  const [camera, light] = [fields(fields(value).camera), fields(fields(value).light)];
  const preset = known(CAMERAS, camera.preset);
  const [rig, dir] = [known(RIGS, light.rig), known(DIRECTIONS, light.dir)];
  if (!preset || !rig || !dir) return undefined;
  const { anchor, norm, up } = fields(fields(value).backdrop);
  const backdrop = [readVector(anchor, MAX_LENGTH), readVector(norm, 0x7fffffff), readVector(up, 0x7fffffff)];
  return {
    camera: present({
      preset,
      fov: between(camera.fov, 0, Math.PI),
      zoom: between(camera.zoom, 0, MAX_ZOOM),
      rot: readAngles(camera.rot),
    })!,
    light: present({ rig, dir, rot: readAngles(light.rot) })!,
    ...(backdrop.every((v) => v) && { backdrop: { anchor: backdrop[0]!, norm: backdrop[1]!, up: backdrop[2]! } }),
  };
}

/** Stored or just imported 3-D settings, checked; `undefined` when none are left. */
export function readThreeD(value: unknown): ThreeD | undefined {
  const s = fields(fields(value).shape);
  const { flat } = fields(value);
  return present({
    scene: readScene(fields(value).scene),
    shape: present({
      bevelTop: readBevel(s.bevelTop),
      bevelBottom: readBevel(s.bevelBottom),
      z: between(s.z, -MAX_LENGTH, MAX_LENGTH) || undefined,
      depth: length(s.depth),
      depthColor: color(s.depthColor),
      contour: length(s.contour),
      contourColor: color(s.contourColor),
      material: known(MATERIALS, s.material),
    }),
    flat: flat && !fields(value).shape ? { z: between(fields(flat).z, -MAX_LENGTH, MAX_LENGTH) ?? 0 } : undefined,
  });
}
