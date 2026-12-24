/**
 * What the names in `<a:scene3d>` and `<a:sp3d>` stand for. ECMA-376 shows
 * most of them only as pictures; the numbers are from [MS-OI29500], and for
 * cameras from LibreOffice (`scene3dhelper.cxx`), which measured Office.
 */

export type Rgb = readonly [number, number, number];

/**
 * Latitude, longitude and revolution in degrees; `fov` for a perspective, with
 * `eye` where the camera is off center; `skew` for an oblique projection: how
 * far, per unit of depth, what lies behind the front moves, and to where.
 */
export type CameraPreset = {
  rot: readonly [lat: number, lon: number, rev: number];
  fov?: number;
  eye?: readonly [x: number, y: number];
  skew?: readonly [x: number, y: number];
};

const turned = (lat: number, lon: number, rev: number, fov?: number): CameraPreset => ({ rot: [lat, lon, rev], fov });

export const CAMERAS = new Map<string, CameraPreset>(Object.entries({
  orthographicFront: turned(0, 0, 0),
  isometricBottomDown: turned(35.4, 314.7, 299.8),
  isometricBottomUp: turned(35.4, 45.3, 60.2),
  isometricLeftDown: turned(35, 45, 0),
  isometricLeftUp: turned(325, 45, 0),
  isometricOffAxis1Left: turned(18, 64, 0),
  isometricOffAxis1Right: turned(18, 334, 0),
  isometricOffAxis1Top: turned(301.3, 306.5, 57.6),
  isometricOffAxis2Left: turned(18, 26, 0),
  isometricOffAxis2Right: turned(18, 296, 0),
  isometricOffAxis2Top: turned(301.3, 53.5, 302.4),
  isometricOffAxis3Bottom: turned(58.7, 306.5, 302.4),
  isometricOffAxis3Left: turned(342, 64, 0),
  isometricOffAxis3Right: turned(342, 334, 0),
  isometricOffAxis4Bottom: turned(58.7, 53.5, 57.6),
  isometricOffAxis4Left: turned(342, 26, 0),
  isometricOffAxis4Right: turned(342, 296, 0),
  isometricRightDown: turned(325, 315, 0),
  isometricRightUp: turned(35, 315, 0),
  isometricTopDown: turned(324.6, 45.3, 299.8),
  isometricTopUp: turned(324.6, 314.7, 60.2),
  perspectiveFront: turned(0, 0, 0, 45),
  perspectiveAbove: turned(340, 0, 0, 45),
  perspectiveAboveLeftFacing: turned(39.3, 14.3, 341.1, 45),
  perspectiveAboveRightFacing: turned(39.3, 345.7, 18.9, 45),
  perspectiveBelow: turned(20, 0, 0, 45),
  perspectiveContrastingLeftFacing: turned(10.4, 43.9, 356.4, 45),
  perspectiveContrastingRightFacing: turned(10.4, 316.1, 3.6, 45),
  perspectiveHeroicExtremeLeftFacing: turned(8.1, 34.5, 357.1, 80),
  perspectiveHeroicExtremeRightFacing: turned(8.1, 325.5, 2.9, 80),
  perspectiveHeroicLeftFacing: turned(349, 14.3, 2.6, 45),
  perspectiveHeroicRightFacing: turned(349, 345.7, 357.4, 45),
  perspectiveLeft: turned(0, 20, 0, 45),
  perspectiveRelaxed: turned(309.6, 0, 0, 45),
  perspectiveRelaxedModerately: turned(324.8, 0, 0, 45),
  perspectiveRight: turned(0, 340, 0, 45),
}));

const SIDES: Record<string, readonly [number, number]> = {
  Front: [0, 0], Top: [0, -1], Bottom: [0, 1], Left: [-1, 0], Right: [1, 0],
  TopLeft: [-1, -1], TopRight: [1, -1], BottomLeft: [-1, 1], BottomRight: [1, 1],
};
for (const [name, [x, y]] of Object.entries(SIDES)) {
  const long = Math.hypot(x, y) || 1;
  const skew = (by: number) => [(by * x) / long, (by * y) / long] as const;
  CAMERAS.set(`oblique${name}`, { rot: [0, 0, 0], skew: skew(0.3) });
  CAMERAS.set(`legacyOblique${name}`, { rot: [0, 0, 0], skew: skew(0.5) });
  CAMERAS.set(`legacyPerspective${name}`, { rot: [0, 0, 0], fov: 65, eye: [x, y] });
}

export const cameraPreset = (name: string): CameraPreset => CAMERAS.get(name) ?? CAMERAS.get('orthographicFront')!;

/** From the camera to the shape at a field of view of 90°, in inches: LibreOffice's 159.76 mm. */
export const EYE_INCHES = 159.76 / 25.4;
/** How far an off-center eye stands beyond the edge of the shape, in inches: its 34.72 mm. */
export const EYE_OFFSET_INCHES = 34.72 / 25.4;

export type Light = {
  color: Rgb;
  /** Where the light goes: right, down, and towards the viewer. */
  to: Rgb;
  scale: number;
  offset: number;
  specular: boolean;
  diffuse: boolean;
};
export type LightRig = { ambient: number; lights: Light[] };

type LightRow = readonly [color: number | Rgb, x: number, y: number, z: number, use?: 's' | 'd' | 'sd', scale?: number, offset?: number];

/**
 * [MS-OI29500] 2.1.1274. Its axes are turned by a quarter against those of the
 * slide, hence the `-y` and `-x`.
 */
const light = ([color, x, y, z, use = 'sd', scale = 1, offset = 0]: LightRow): Light => {
  const length = Math.hypot(x, y, z);
  return {
    color: typeof color === 'number' ? [color, color, color] : color,
    to: [-y / length, -x / length, z / length],
    scale,
    offset,
    specular: use.includes('s'),
    diffuse: use.includes('d'),
  };
};
const rig = (ambient: number, ...rows: LightRow[]): LightRig => ({ ambient, lights: rows.map(light) });

export const RIGS = new Map<string, LightRig>(Object.entries({
  threePt: rig(0, [1.141, -0.6515, -0.2693, -0.7093], [0.5, 0.8482, 0.2469, -0.4686], [1, 0.5634, -0.2812, 0.7769]),
  balanced: rig(0.13, [1.05, 0.5263, -0.4092, -0.7453], [1, -0.9386, 0.3426, -0.041], [0.5, 0.0934, 0.763, 0.6396]),
  soft: rig(0.3, [0.8, -0.6897, 0.2484, -0.6802, 'sd', 0.5, 0.5]),
  harsh: rig(0.28, [0.88, 0.6689, -0.6755, -0.3104], [0.88, -0.592, -0.7371, -0.326]),
  flood: rig(0.13, [1.1, 0.5685, -0.7651, -0.3022], [1.1, -0.2366, -0.9595, -0.1531], [0.55, -0.8982, 0.1386, -0.4171]),
  contrasting: rig(1, [1, 0, -1, 0, 's'], [1, 0, 1, 0, 's']),
  morning: rig(0,
    [[0.669, 0.648, 0.596], 0.6574, -0.7316, -0.1806], [[0.459, 0.454, 0.385], -0.2781, -0.4509, -0.8482, 'd'],
    [[0.9, 0.86, 0.83], 0.672, -0.6185, -0.4073, 'd'], [[0.911, 0.846, 0.728], -0.1825, 0.968, 0.1722]),
  sunrise: rig(0,
    [[0.667, 0.63, 0.527], 0.6574, -0.7316, -0.1806], [[0.459, 0.459, 0.371], -0.2781, -0.4509, -0.8482, 'd'],
    [[0.826, 0.712, 0.638], 0.672, -0.6185, -0.4073, 'd'], [[1.511, 1.319, 0.994], -0.1825, 0.968, 0.1722, 'd']),
  sunset: rig(0,
    [[0.672, 0.169, 0.169], 0.6574, -0.7316, -0.1806], [[0.459, 0.448, 0.327], 0.0922, -0.3551, -0.9303, 'd'],
    [[0.775, 0.612, 0.502], 0.672, -0.6185, -0.4073, 'd'], [[0.761, 0.69, 0.397], -0.424, 0.8891, 0.1722, 'd']),
  chilly: rig(0.11,
    [[0.31, 0.32, 0.32], 0.6574, -0.7316, -0.1806], [0.45, -0.3539, -0.1505, -0.9231, 'd'],
    [[1.03, 1.02, 1.15], 0.672, -0.6185, -0.4073, 'd'], [[0.41, 0.45, 0.48], -0.5781, 0.7976, 0.1722]),
  freezing: rig(0,
    [[0.53, 0.567, 0.661], 0.6574, -0.7316, -0.1806], [[0.37, 0.461, 0.461], -0.2781, -0.4509, -0.8482, 'd'],
    [[0.649, 0.638, 0.904], 0.672, -0.6185, -0.4073, 'd'], [[0.971, 1.19, 1.363], -0.1825, 0.968, 0.1722]),
  flat: rig(1, [0.821, -0.9546, -0.1619, -0.2502, 's'], [[2.072, 2.54, 2.91], 0.0009, 0.8605, 0.5095, 's'],
    [3.843, 0.6574, -0.7316, -0.1806, 's']),
  twoPt: rig(0.25, [0.84, 0.5266, -0.4089, -0.7454], [0.3, -0.8983, 0.2365, -0.3704]),
  glow: rig(1, [1, 0, -1, 0], [0.7, 0, 1, 0]),
  brightRoom: rig(1.5, [1, 0, -1, 0, 'd'], [1, 0.8227, -0.1882, -0.5364, 's'], [-0.5, 0, 0, -1, 'd'], [0.5, 0, 1, 0, 'd']),
}));

/** [MS-OI29500] 2.1.1324: a key and a fill light, the latter diffuse only. */
const LEGACY_LIGHTS: Array<[key: Rgb, fill: Rgb]> = [
  [[0, 0, -0.2], [0, 0, -0.2]],
  [[-1, -1, -0.2], [0, 1, -0.2]],
  [[0, -1, -0.2], [0, 1, -0.2]],
  [[1, -1, -0.2], [0, 1, -0.2]],
];
const LEGACY_COLORS = {
  Flat: [0.305, 0.58, 0.58, 0.5, 0.5],
  Normal: [0.153, 0.671, 0.366, 0.5, 0.5],
  Harsh: [0.061, 0.793, 0.214, 1, 0],
} as const;
for (const [name, [ambient, key, fill, scale, offset]] of Object.entries(LEGACY_COLORS)) {
  LEGACY_LIGHTS.forEach(([k, f], i) =>
    RIGS.set(`legacy${name}${i + 1}`, rig(ambient, [key, ...k], [fill, ...f, 'd', scale, offset])));
}

export const lightRig = (name: string): LightRig => RIGS.get(name) ?? RIGS.get('threePt')!;

/** Turn of a rig about the line of sight ↔ `ST_LightRigDirection`, in degrees. */
export const RIG_TURNS: Record<string, number> = { t: 0, tr: 45, r: 90, br: 135, b: 180, bl: -135, l: -90, tl: -45 };

export type Material = {
  /** Shares of the shape's color and of white in what it scatters. */
  color: number;
  white: number;
  /** What it mirrors: a gray, or a mix of the shape's color with white. */
  shine: number | ((shape: number) => number);
  power: number;
  blinn: boolean;
  /** How much the scattered light, and the opacity, change towards edges seen at a slant. */
  fresnel: number;
  alphaFresnel: number;
  alpha: number;
  /** Shows its own color, whatever the light. */
  emissive?: boolean;
};

const material = (
  shine: Material['shine'], power: number,
  { color = 1, white = 0, blinn = false, fresnel = 0, alphaFresnel = 0, alpha = 1, emissive }: Partial<Material> = {},
): Material => ({ color, white, shine, power, blinn, fresnel, alphaFresnel, alpha, ...(emissive && { emissive }) });

/** [MS-OI29500] 2.1.1334. */
export const MATERIALS = new Map<string, Material>(Object.entries({
  legacyMatte: material(0, 0, { blinn: true }),
  legacyPlastic: material(1, 32, { blinn: true }),
  legacyMetal: material((c) => c, 32, { blinn: true, color: 2 / 3 }),
  matte: material(0, 0),
  plastic: material(0.6, 12),
  metal: material((c) => (0.8 * c + 0.2) * -0.4 + 1.4, 12, { fresnel: 4 }),
  warmMatte: material(0.3, 8),
  translucentPowder: material(0.3, 10, { blinn: true, fresnel: 2, alphaFresnel: -1, alpha: 0.7 }),
  powder: material(0.3, 10, { blinn: true, fresnel: 2 }),
  dkEdge: material(1, 35, { fresnel: -2 }),
  softEdge: material(1, 35, { fresnel: 4, alphaFresnel: -10 }),
  clear: material(0.6, 20, { fresnel: -8, alphaFresnel: 1, alpha: 0.1 }),
  flat: material(0.8, 50, { fresnel: -4, emissive: true }),
  softmetal: material((c) => 0.5 * c + 0.5, 8),
}));

/** `undefined` for `legacyWireframe`, which shows edges only. */
export const materialOf = (name: string | undefined): Material | undefined =>
  name === 'legacyWireframe' ? undefined : (MATERIALS.get(name ?? '') ?? MATERIALS.get('warmMatte')!);

/**
 * Bevel profiles, [MS-OI29500] 2.1.1316, from the edge (0, 0) inwards (x) and
 * up (y): numbers in groups of 2 for a line, 4 for a quadratic and 6 for a
 * cubic curve. One that ends early leaves the rest of the width level: the
 * example images of ECMA-376 show it so.
 */
export const PROFILES = new Map<string, number[][]>(Object.entries({
  angle: [[1, 1]],
  artDeco: [[0, 0.184095, 0.149238, 0.333333, 0.333333, 0.333333], [0.333333, 0.701523, 0.63181, 1, 1, 1]],
  circle: [[0, 0.55627, 0.44373, 1, 1, 1]],
  convex: [
    [0, 0.07082, 0.0297458, 0.1, 0.101416, 0.1], [0.501416, 0.1, 0.9, 0.7, 0.901416, 0.899999],
    [0.9, 0.97167, 0.93343, 1, 1, 1],
  ],
  coolSlant: [[0, 0.138122, 0, 0.2, 0.271356, 0.775535], [0.377654, 1, 0.519455, 1, 0.583589, 1]],
  cross: [
    [0, 0.05563, 0.04437, 0.1, 0.1, 0.1], [0.4, 0.1], [0.45563, 0.1, 0.5, 0.14437, 0.5, 0.2], [0.5, 0.9],
    [0.5, 0.95563, 0.54437, 1, 0.6, 1],
  ],
  divot: [
    [0, 0.236604, 0.119276, 0.607024, 0.263046, 0.760235], [0.361098, 0.864726, 0.457934, 0.909567, 0.537806, 0.925082],
    [0.559245, 0.929246, 0.567625, 0.89793, 0.542066, 0.845567], [0.484073, 0.726757, 0.477103, 0.393693, 0.551651, 0.393693],
    [0.899894, 0.393693], [0.99148, 0.393693, 0.958466, 0.746659, 0.907348, 0.779629], [0.879394, 0.797658],
    [0.845545, 0.819489, 0.848775, 0.954172, 0.874334, 0.971627], [0.915883, 1, 1, 1],
  ],
  hardEdge: [
    [0, 0.092437, 0.042353, 0.305322], [0.170124, 0.947558], [0.177203, 0.983142, 0.2, 1, 0.268235, 0.998599],
    [0.614118, 0.998599], [0.647059, 0.998599, 0.656471, 0.987395, 0.663529, 0.969188],
    [0.687006, 0.908633, 0.802353, 0.822129, 1, 0.822129],
  ],
  relaxedInset: [[0, 0.367, 0.124605, 0.82, 0.507899, 1], [0.724115, 0.737, 0.790455, 0.64, 1, 0.64]],
  riblet: [
    [0, 0.238519, 0.132047, 0.500741, 0.357567, 0.731852], [0.513167, 0.891311, 0.563798, 0.912593, 0.735905, 0.912593],
    [0.873887, 0.912593], [0.956973, 0.912593, 0.878338, 1, 1, 1],
  ],
  slope: [
    [0, 0.125, 0.025, 0.25], [0.125, 0.75], [0.175, 1, 0.25, 1, 0.375, 1], [0.5, 1], [0.625, 1, 0.7, 1, 0.75, 0.75],
    [0.875, 0.125], [0.9, 0.01, 0.98, 0.01, 1, 0.01],
  ],
  softRound: [[0, 0.4775, 0.0968736, 1, 0.156301, 1], [0.264179, 1, 0.376919, 0.33333, 1, 0.33333]],
}));

export const PROFILE_STEPS = 256;

/** Height (0..1) of a bevel at evenly spaced points of its width, edge first. */
export function bevelProfile(preset: string): Float32Array {
  const known = profiles.get(preset);
  if (known) return known;
  const curves = PROFILES.get(preset) ?? PROFILES.get('circle')!;
  const out = new Float32Array(PROFILE_STEPS + 1);
  let [x0, y0] = [0, 0];
  let [px, py] = [0, 0];
  const mark = (x: number, y: number) => {
    // Where the curve doubles back, what shows from the front is the top.
    const [a, b] = x < px ? [x, px] : [px, x];
    const [ya, yb] = x < px ? [y, py] : [py, y];
    for (let i = Math.ceil(a * PROFILE_STEPS); i <= b * PROFILE_STEPS && i <= PROFILE_STEPS; i++) {
      const t = b > a ? (i / PROFILE_STEPS - a) / (b - a) : 1;
      if (i >= 0) out[i] = Math.max(out[i], ya + (yb - ya) * t);
    }
    [px, py] = [x, y];
  };
  for (const c of curves) {
    const steps = c.length === 2 ? 1 : 64;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      if (c.length === 2) mark(c[0], c[1]);
      else if (c.length === 4) mark(2 * u * t * c[0] + u * u * x0 + t * t * c[2], 2 * u * t * c[1] + u * u * y0 + t * t * c[3]);
      else {
        const [k0, k1, k2, k3] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
        mark(k0 * x0 + k1 * c[0] + k2 * c[2] + k3 * c[4], k0 * y0 + k1 * c[1] + k2 * c[3] + k3 * c[5]);
      }
    }
    [x0, y0] = c.slice(-2);
  }
  for (let i = Math.ceil(x0 * PROFILE_STEPS); i <= PROFILE_STEPS; i++) out[i] = Math.max(out[i], y0);
  profiles.set(preset, out);
  return out;
}
const profiles = new Map<string, Float32Array>();
