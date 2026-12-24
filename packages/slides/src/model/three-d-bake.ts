import { boundsOf, distanceAt, polygonField, type DistanceField, type Points, type Rim } from './distance-field';
import type { ThreeD } from './three-d';
import {
  bevelProfile,
  cameraPreset,
  EYE_INCHES,
  EYE_OFFSET_INCHES,
  lightRig,
  materialOf,
  PROFILE_STEPS,
  RIG_TURNS,
  type LightRig,
  type Material,
  type Rgb,
} from './three-d-presets';

/**
 * The bevels, the depth and the light of a shape, worked out on the CPU into
 * maps that a canvas or an SVG lays over the flat drawing. Nothing is read
 * from that drawing: it may hold a picture that forbids it, and the server has
 * no pixels at all. No DOM here.
 *
 * The solid is a height field over the distance to the outline, so any outline
 * will do: one with holes, or the letters of a text. Lengths are in the units
 * of the outline, x to the right, y down and z towards the viewer.
 */

type Vec = readonly [number, number, number];
const DEGREE = Math.PI / 180;

/** A light brighter than this many times the color itself is cut. */
export const MAX_LIGHT = 2;

/** Rows of a rotation. Office turns about y, then x, then z. */
type Rotation = readonly [Vec, Vec, Vec];

function rotation(lat: number, lon: number, rev: number): Rotation {
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(lat), Math.sin(lat), Math.cos(lon), Math.sin(lon), Math.cos(rev), Math.sin(rev)];
  // z · x · y, with the y axis pointing down.
  const m: Rotation = [[cy, 0, -sy], [sx * sy, cx, sx * cy], [cx * sy, -sx, cx * cy]];
  const [a, b, c] = m;
  return [
    [cz * a[0] + sz * b[0], cz * a[1] + sz * b[1], cz * a[2] + sz * b[2]],
    [-sz * a[0] + cz * b[0], -sz * a[1] + cz * b[1], -sz * a[2] + cz * b[2]],
    c,
  ];
}

const times = (m: Rotation, [x, y, z]: Vec): Vec =>
  [m[0][0] * x + m[0][1] * y + m[0][2] * z, m[1][0] * x + m[1][1] * y + m[1][2] * z, m[2][0] * x + m[2][1] * y + m[2][2] * z];

/** Flips in effect: the light and the camera are not mirrored with the shape. */
export type Mirror = { h: boolean; v: boolean };

/** How a scene of a `w × h` box shows its points. */
export type Projection = {
  /** Shape → screen, both from the corner of the box. */
  project(x: number, y: number, z: number): { x: number; y: number };
  /** The line of sight through a point of the screen: `at + t · along`, `t` rising towards the viewer. */
  sight(x: number, y: number): { at: Vec; along: Vec };
  /** The same as six numbers in `ray`. */
  aim(x: number, y: number, ray: Float64Array): void;
  /** The front looks as if there were no camera. */
  frontal: boolean;
  /** Points of a plane go to the screen by one affine matrix. */
  parallel: boolean;
};

export function projection(
  scene: ThreeD['scene'],
  { w, h }: { w: number; h: number },
  pxPerInch: number,
  mirror: Mirror = { h: false, v: false },
): Projection {
  const preset = cameraPreset(scene?.camera.preset ?? 'orthographicFront');
  const { rot, fov, zoom = 1 } = scene?.camera ?? {};
  const [lat, lon, rev] = rot ? [rot.lat, rot.lon, rot.rev] : preset.rot.map((v) => v * DEGREE);
  const [fx, fy] = [mirror.h ? -1 : 1, mirror.v ? -1 : 1];
  const flat = rotation(lat, lon, rev);
  // The same camera, seen by a mirrored shape.
  const m = flat.map((row, i) => row.map((v, j) => v * [fx, fy, 1][i] * [fx, fy, 1][j])) as unknown as Rotation;
  const skew = [(preset.skew?.[0] ?? 0) * fx, (preset.skew?.[1] ?? 0) * fy];
  const half = Math.tan(Math.max(0.01, Math.min(3.1, preset.fov ? (fov ?? preset.fov * DEGREE) : 0)) / 2);
  const eye = preset.fov ? (EYE_INCHES * pxPerInch) / half : Infinity;
  const beyond = EYE_OFFSET_INCHES * pxPerInch;
  const [ex, ey] = [
    (preset.eye?.[0] ?? 0) * (w / 2 + beyond) * fx,
    (preset.eye?.[1] ?? 0) * (h / 2 + beyond) * fy,
  ];
  const scale = Math.max(0.01, zoom);
  const parallel = eye === Infinity;
  const straight = m.every((row, i) => row.every((v, j) => Math.abs(v - (i === j ? 1 : 0)) < 1e-6));
  return {
    parallel,
    frontal: straight && scale === 1,
    project(x, y, z) {
      const p = times(m, [x - w / 2, y - h / 2, z]);
      if (parallel) return { x: w / 2 + scale * (p[0] - skew[0] * p[2]), y: h / 2 + scale * (p[1] - skew[1] * p[2]) };
      const k = eye / Math.max(eye * 0.05, eye - p[2]);
      return { x: w / 2 + scale * (ex + (p[0] - ex) * k), y: h / 2 + scale * (ey + (p[1] - ey) * k) };
    },
    sight(x, y) {
      const r = new Float64Array(6);
      this.aim(x, y, r);
      return { at: [r[0], r[1], r[2]], along: [r[3], r[4], r[5]] };
    },
    aim(x, y, ray) {
      const sx = (x - w / 2) / scale;
      const sy = (y - h / 2) / scale;
      const dx = parallel ? skew[0] : (ex - sx) / eye;
      const dy = parallel ? skew[1] : (ey - sy) / eye;
      for (let i = 0; i < 3; i++) {
        ray[i] = m[0][i] * sx + m[1][i] * sy;
        ray[i + 3] = m[0][i] * dx + m[1][i] * dy + m[2][i];
      }
      ray[0] += w / 2;
      ray[1] += h / 2;
    },
  };
}

type Shader = (n: ArrayLike<number>, view: ArrayLike<number>, out: Float64Array, at: number) => void;

/**
 * [MS-OI29500] names a Fresnel exponent for each material but no formula. These
 * fit the example images of ECMA-376: a negative one takes all light from an
 * edge seen side on, a positive one adds this much.
 */
const SLANT_GAIN = 0.2;

/** Writes light (3), shine (3) and opacity for a surface with normal `n`. */
function shader(rig: LightRig, m: Material, color: Rgb): Shader {
  const shine = typeof m.shine === 'number' ? [m.shine, m.shine, m.shine] : color.map(m.shine);
  const slant = (f: number, facing: number) =>
    (f < 0 ? 1 - (1 - facing) ** -f : f > 0 ? 1 + SLANT_GAIN * (1 - facing) ** f : 1);
  // Called for every pixel: no arrays are made here.
  const scattered = new Float64Array(3);
  const mirrored = new Float64Array(3);
  return (n, view, out, at) => {
    const nx = n[0], ny = n[1], nz = n[2], vx = view[0], vy = view[1], vz = view[2];
    const toEye = nx * vx + ny * vy + nz * vz;
    const facing = Math.max(0, Math.min(1, toEye));
    scattered.fill(rig.ambient);
    mirrored.fill(0);
    const fresnel = slant(m.fresnel, facing);
    for (let k = 0; k < rig.lights.length; k++) {
      const light = rig.lights[k];
      const { color: c, to } = light;
      const toward = -(nx * to[0] + ny * to[1] + nz * to[2]);
      if (light.diffuse) {
        const amount = Math.max(0, toward * light.scale + light.offset) * fresnel;
        for (let i = 0; i < 3; i++) scattered[i] += c[i] * amount;
      }
      if (!light.specular || !(m.power > 0) || !(toward > 0)) continue;
      let cos: number;
      if (m.blinn) {
        const hx = vx - to[0], hy = vy - to[1], hz = vz - to[2];
        cos = (nx * hx + ny * hy + nz * hz) / (Math.sqrt(hx * hx + hy * hy + hz * hz) || 1);
      } else {
        cos = 2 * toward * toEye + (to[0] * vx + to[1] * vy + to[2] * vz);
      }
      if (!(cos > 0)) continue;
      const amount = cos ** m.power;
      for (let i = 0; i < 3; i++) mirrored[i] += c[i] * amount;
    }
    for (let i = 0; i < 3; i++) {
      out[at + i] = m.emissive ? 1 : Math.max(0, m.color * scattered[i]);
      out[at + 3 + i] = Math.max(0, shine[i] * mirrored[i] + (m.emissive ? 0 : m.white * scattered[i]));
    }
    out[at + 6] = m.alphaFresnel > 0
      ? Math.min(1, m.alpha + (1 - facing) ** m.alphaFresnel)
      : m.alpha * slant(m.alphaFresnel, facing);
  };
}

/** The rig of a scene in the coordinates of a shape with `mirror`. It turns with the shape, not with the camera. */
function sceneLights(scene: ThreeD['scene'], mirror: Mirror): LightRig {
  const rig = lightRig(scene?.light.rig ?? 'threePt');
  const { rot, dir } = scene?.light ?? {};
  const turn = (RIG_TURNS[dir ?? 't'] ?? 0) * DEGREE;
  // A camera's angles turn the shape before it; a rig's turn the lights, the other way round.
  const [r0, r1, r2] = rot ? rotation(rot.lat, rot.lon, rot.rev) : rotation(0, 0, turn);
  const m: Rotation = [[r0[0], r1[0], r2[0]], [r0[1], r1[1], r2[1]], [r0[2], r1[2], r2[2]]];
  const lights = rig.lights.map((l) => {
    const [x, y, z] = times(m, l.to);
    return { ...l, to: [mirror.h ? -x : x, mirror.v ? -y : y, z] as Vec };
  });
  return { ...rig, lights };
}

/** The solid over an outline: its height by the distance from the edge. */
type Solid = {
  field: DistanceField;
  /** Widths and heights of the bevels; no bevel is of no height. */
  top: { w: number; h: number; profile: Float32Array };
  bottom: { w: number; h: number; profile: Float32Array };
  depth: number;
  contour: number;
};

const rise = (b: Solid['top'], d: number): number => {
  const { w, h, profile } = b;
  if (!h || d <= 0) return 0;
  if (d >= w) return h * profile[PROFILE_STEPS];
  const at = (d / w) * PROFILE_STEPS;
  const i = Math.floor(at);
  return h * (profile[i] + (profile[i + 1] - profile[i]) * (at - i));
};

/** How steep a bevel is at `d`, over a cell of the grid. */
const slopeAt = (b: Solid['top'], d: number, cell: number): number => {
  if (!b.h || d < -cell || d > b.w) return 0;
  const half = Math.min(cell / 2, b.w / 16);
  const at = Math.max(half, d);
  return (rise(b, at + half) - rise(b, at - half)) / (2 * half);
};

/** What the eye meets: where the solid is front, wall or contour. */
const enum Part { Front, Wall, Contour }

export type SolidBake = {
  /** The box the maps cover, in the units of the outline. */
  x: number;
  y: number;
  w: number;
  h: number;
  cols: number;
  rows: number;
  /** RGB by which to multiply the color, of which 255 is {@link MAX_LIGHT}; opaque. */
  light: Uint8ClampedArray;
  /** RGB to add; opaque. Absent when there is none. */
  shine?: Uint8ClampedArray;
  /** Opacity of the solid, and of its walls and contours alone. Absent for a frontal bake. */
  cover?: Uint8ClampedArray;
  wall?: Uint8ClampedArray;
  contour?: Uint8ClampedArray;
  /** For each of some heights, lowest first, the part of the front nearest to it. */
  fronts?: Array<{ z: number; mask: Uint8ClampedArray }>;
  /** Height of the level middle, on which text stands. */
  face: number;
  /**
   * How bright that is, 0..1. The example images of ECMA-376 show text dimmed
   * by it, but not where the camera looks straight at the front.
   */
  textLight: number;
};

export type BakeOptions = {
  /** The box the scene is centered on. */
  size: { w: number; h: number };
  pxPerInch: number;
  /** Pixels per unit the result is shown at. */
  scale: number;
  mirror?: Mirror;
  /** The color of the shape, 0..1, which metals mirror. */
  color?: Rgb;
  /** Bounds on the pixels of a map, and on the heights a turned bevel is drawn at. */
  maxCells?: number;
  maxFronts?: number;
};

/** About 10 ms from the front, and 150 ms when the solid is turned. */
const MAX_CELLS = 250_000;
const MAX_TURNED_CELLS = 100_000;
/** Heights a turned bevel is drawn at. */
const MAX_FRONTS = 6;

export type SolidOutline =
  | ({ loops: readonly Points[]; evenodd?: boolean } & Rim)
  | { field: DistanceField };

/** Whether the settings show: a turned camera, a bevel, depth or a contour. */
export function isSolid(threeD: ThreeD | undefined): threeD is ThreeD {
  const s = threeD?.shape;
  if (s?.material === 'legacyWireframe') return false;
  return !!s?.bevelTop || !!s?.depth || !!s?.contour || isTurned(threeD?.scene);
}

/** Whether the camera shows a flat thing other than it is. */
export function isTurned(scene: ThreeD['scene']): boolean {
  return !!scene && !projection(scene, { w: 1, h: 1 }, 96).frontal;
}

export function bakeSolid(outline: SolidOutline, threeD: ThreeD, opts: BakeOptions): SolidBake | undefined {
  const { size, pxPerInch, mirror = { h: false, v: false }, color = [0.5, 0.5, 0.5] } = opts;
  const mat = materialOf(threeD.shape?.material);
  if (!mat) return undefined;
  const s = threeD.shape ?? {};
  const bevel = (b: typeof s.bevelTop) => ({ w: b?.w ?? 0, h: b?.h ?? 0, profile: bevelProfile(b?.preset ?? '') });
  const [top, bottom] = [bevel(s.bevelTop), bevel(s.bevelBottom)];
  const camera = projection(threeD.scene, size, pxPerInch, mirror);
  const contour = s.contour ?? 0;
  const oblique = !camera.parallel || camera.sight(0, 0).along.slice(0, 2).some((v) => Math.abs(v) > 1e-6);
  const turned = !camera.frontal || (oblique && (s.depth || top.h || bottom.h));
  const cell = 1 / Math.max(1e-3, opts.scale);
  const field = 'field' in outline
    ? outline.field
    : polygonField(outline.loops, {
        ...outline, cell, margin: contour + 2 * cell, maxCells: Math.min(opts.maxCells ?? Infinity, turned ? MAX_TURNED_CELLS : MAX_CELLS),
        reach: Math.max(top.w, bottom.w, contour) + 2 * cell,
      });
  if (!field) return undefined;
  const solid: Solid = { field, top, bottom, depth: s.depth ?? 0, contour };
  const shade = shader(sceneLights(threeD.scene, mirror), mat, color);
  return turned ? bakeTurned(solid, s.z ?? 0, camera, shade, cell, opts) : bakeFrontal(solid, shade);
}

/** Straight from the front: every cell of the grid is one pixel, and what is drawn stays where it is. */
function bakeFrontal({ field, top, contour }: Solid, shade: Shader): SolidBake {
  const { cols, rows, cell, distance } = field;
  const view: Vec = [0, 0, 1];
  // The light depends on where the slope faces and how steep it is, nothing else.
  const TURNS = 256;
  const steps = Math.min(PROFILE_STEPS, Math.max(8, Math.ceil((top.w / cell) * 4)));
  const table = new Float64Array(top.h ? (steps + 1) * TURNS * 7 : 7);
  const flat = new Float64Array(7);
  shade(view, view, flat, 0);
  if (top.h) {
    for (let i = 0; i <= steps; i++) {
      const steep = slopeAt(top, (i / steps) * top.w, cell);
      const long = Math.hypot(steep, 1);
      for (let t = 0; t < TURNS; t++) {
        const a = (t / TURNS) * 2 * Math.PI;
        shade([(-steep * Math.cos(a)) / long, (-steep * Math.sin(a)) / long, 1 / long], view, table, (i * TURNS + t) * 7);
      }
    }
  }
  const light = opaque(cols * rows);
  const shine = opaque(cols * rows);
  const edge = contour ? new Uint8ClampedArray(cols * rows * 4) : undefined;
  let shines = false;
  let fades = flat[6] < 1;
  const cover = new Uint8ClampedArray(cols * rows * 4);
  for (let r = 0, i = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++, i++) {
      const d = distance[i];
      let [from, k] = [flat, 0];
      if (top.h && d < top.w) {
        const gx = distance[c + 1 < cols ? i + 1 : i] - distance[c > 0 ? i - 1 : i];
        const gy = distance[r + 1 < rows ? i + cols : i] - distance[r > 0 ? i - cols : i];
        const turn = Math.round((Math.atan2(gy, gx) / (2 * Math.PI)) * TURNS) & (TURNS - 1);
        [from, k] = [table, (Math.round((Math.max(0, d) / top.w) * steps) * TURNS + turn) * 7];
      }
      for (let j = 0; j < 3; j++) {
        light[4 * i + j] = (from[k + j] / MAX_LIGHT) * 255;
        shine[4 * i + j] = from[k + 3 + j] * 255;
      }
      shines ||= shine[4 * i] + shine[4 * i + 1] + shine[4 * i + 2] > 0;
      fades ||= from[k + 6] < 1;
      cover[4 * i + 3] = from[k + 6] * 255;
      if (edge) edge[4 * i + 3] = Math.max(0, Math.min(1, 0.5 - d / cell)) * Math.max(0, Math.min(1, 0.5 + (contour + d) / cell)) * 255;
    }
  }
  return {
    x: field.x - cell / 2, y: field.y - cell / 2, w: cols * cell, h: rows * cell, cols, rows, light,
    ...(shines && { shine }),
    ...(fades && { cover }),
    ...(edge && { contour: edge }),
    face: 0,
    textLight: 1,
  };
}

function opaque(pixels: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(pixels * 4);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  return out;
}

/** Light (3), shine (3), opacity, then how much is front, wall and contour, and the height of the front. */
const FIELDS = 11;

/** From any other side: a line of sight for every pixel, followed to where it meets the solid. */
function bakeTurned(
  flat: Solid, z: number, camera: Projection, shade: Shader, wanted: number,
  { size, maxCells = Infinity, maxFronts = MAX_FRONTS }: BakeOptions,
): SolidBake | undefined {
  const { top, bottom, depth, contour } = flat;
  // The contour is a flange around the foot of the bevel.
  const field = contour ? { ...flat.field, distance: flat.field.distance.map((d) => d + contour) } : flat.field;
  const solid = { ...flat, field };
  const [zTop, zBottom] = [Math.max(...top.profile) * top.h, -depth - Math.max(...bottom.profile) * bottom.h];
  const x1 = field.x + (field.cols - 1) * field.cell;
  const y1 = field.y + (field.rows - 1) * field.cell;
  const corners = [zTop, zBottom].flatMap((at) =>
    [[field.x, field.y], [x1, field.y], [field.x, y1], [x1, y1]].map(([x, y]) => camera.project(x, y, at + z)));
  const box = boundsOf([corners])!;
  const limit = Math.min(maxCells, MAX_TURNED_CELLS);
  const pixel = Math.max(wanted, Math.sqrt(((box.x1 - box.x0) * (box.y1 - box.y0)) / limit));
  const [cols, rows] = [Math.ceil((box.x1 - box.x0) / pixel) + 2, Math.ceil((box.y1 - box.y0) / pixel) + 2];
  if (!(cols * rows <= limit * 2 + 1000)) return undefined;
  const [left, upper] = [box.x0 - pixel, box.y0 - pixel];
  const data = new Float64Array(cols * rows * FIELDS);
  const ray = new Float64Array(6);
  const cast = (x: number, y: number, at: number, out: Float64Array) => {
    camera.aim(x, y, ray);
    ray[2] -= z;
    march(solid, ray, zTop, zBottom, shade, out, at);
  };
  for (let r = 0, i = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++, i += FIELDS) cast(left + (c + 0.5) * pixel, upper + (r + 0.5) * pixel, i, data);
  }
  smooth(data, cols, rows, (c, r, dx, dy, out) =>
    cast(left + (c + 0.5 + dx) * pixel, upper + (r + 0.5 + dy) * pixel, 0, out));

  const levels = zTop > 0 ? Math.max(1, Math.min(maxFronts, Math.ceil(zTop / (1.5 * pixel)))) : 1;
  const mask = () => new Uint8ClampedArray(cols * rows * 4);
  const [light, shine, cover, wall, edge] = [opaque(cols * rows), opaque(cols * rows), mask(), mask(), mask()];
  const fronts = Array.from({ length: levels }, (_, i) => ({ z: levels > 1 ? (i / (levels - 1)) * zTop + z : zTop + z, mask: mask() }));
  let [shines, walls, edges] = [false, false, false];
  for (let i = 0, p = 0; p < data.length; i += 4, p += FIELDS) {
    const share = data[p + 7] + data[p + 8] + data[p + 9];
    if (!share) continue;
    for (let j = 0; j < 3; j++) {
      light[i + j] = (data[p + j] / share / MAX_LIGHT) * 255;
      shine[i + j] = (data[p + 3 + j] / share) * 255;
    }
    shines ||= shine[i] + shine[i + 1] + shine[i + 2] > 0;
    cover[i + 3] = data[p + 6] * 255;
    // Fully covered where the solid is, and faded once, by `cover`.
    wall[i + 3] = Math.min(1, data[p + 8] / Math.min(1, share)) * 255;
    edge[i + 3] = Math.min(1, data[p + 9] / Math.min(1, share)) * 255;
    walls ||= data[p + 8] > 0;
    edges ||= data[p + 9] > 0;
    if (data[p + 7] > 0) {
      const level = levels > 1 ? Math.round((data[p + 10] / data[p + 7] / zTop) * (levels - 1)) : 0;
      fronts[Math.max(0, Math.min(levels - 1, level))].mask[i + 3] = 255;
    }
  }
  return {
    x: left, y: upper, w: cols * pixel, h: rows * pixel, cols, rows, light, cover, fronts,
    face: rise(top, Infinity) + z,
    textLight: camera.frontal && camera.parallel ? 1 : faceLight(shade, camera, size),
    ...(shines && { shine }),
    ...(walls && { wall }),
    ...(edges && { contour: edge }),
  };
}

function faceLight(shade: Shader, camera: Projection, { w, h }: BakeOptions['size']): number {
  const { along } = camera.sight(w / 2, h / 2);
  const length = Math.hypot(...along);
  const out = new Float64Array(7);
  shade([0, 0, 1], [along[0] / length, along[1] / length, along[2] / length], out, 0);
  return Math.min(1, (out[0] + out[1] + out[2]) / 3);
}

/** Samples a pixel is split into where it differs from its neighbors. */
const SPLIT = 3;
const EDGE = 0.06;

/** Cast four and more lines of sight where one is not enough: along creases and edges. */
function smooth(
  data: Float64Array, cols: number, rows: number,
  cast: (c: number, r: number, dx: number, dy: number, out: Float64Array) => void,
): void {
  const rough = new Uint8Array(cols * rows);
  const compare = (a: number, b: number) => {
    for (const j of [0, 1, 3, 6, 7, 8, 9]) {
      if (Math.abs(data[a * FIELDS + j] - data[b * FIELDS + j]) > EDGE) {
        rough[a] = rough[b] = 1;
        return;
      }
    }
  };
  for (let r = 0, i = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++, i++) {
      if (c + 1 < cols) compare(i, i + 1);
      if (r + 1 < rows) compare(i, i + cols);
    }
  }
  const one = new Float64Array(FIELDS);
  for (let i = 0; i < rough.length; i++) {
    if (!rough[i]) continue;
    data.fill(0, i * FIELDS, (i + 1) * FIELDS);
    for (let a = 0; a < SPLIT; a++) for (let b = 0; b < SPLIT; b++) {
      cast(i % cols, Math.floor(i / cols), (a + 0.5) / SPLIT - 0.5, (b + 0.5) / SPLIT - 0.5, one);
      for (let j = 0; j < FIELDS; j++) data[i * FIELDS + j] += one[j] / (SPLIT * SPLIT);
    }
  }
}

/** Bounds the steps along one line of sight. */
const MAX_STEPS = 400;

/** The normal and the view of a hit. */
const normal = new Float64Array(3);
const view = new Float64Array(3);

function march(
  solid: Solid, ray: Float64Array, zTop: number, zBottom: number,
  shade: Shader, out: Float64Array, at: number,
): void {
  const { field, top, bottom, depth, contour } = solid;
  const ax = ray[0], ay = ray[1], az = ray[2], bx = ray[3], by = ray[4], bz = ray[5];
  out.fill(0, at, at + FIELDS);
  const lateral = Math.sqrt(bx * bx + by * by);
  const length = Math.sqrt(lateral * lateral + bz * bz);
  // `t` falls from where the line enters the solid's range of heights to where it leaves.
  let t = Infinity;
  let end = -Infinity;
  if (Math.abs(bz) > 1e-6 * length) {
    const t0 = (zTop - az) / bz;
    const t1 = (zBottom - az) / bz;
    t = Math.max(t0, t1);
    end = Math.min(t0, t1);
  } else if (az > zTop || az < zBottom) return;
  if (lateral > 1e-9) {
    const cx = field.x + ((field.cols - 1) * field.cell) / 2;
    const cy = field.y + ((field.rows - 1) * field.cell) / 2;
    const radius = Math.hypot(field.cols, field.rows) * field.cell;
    const mid = ((cx - ax) * bx + (cy - ay) * by) / (lateral * lateral);
    t = Math.min(t, mid + radius / lateral);
    end = Math.max(end, mid - radius / lateral);
  }
  if (!Number.isFinite(t - end)) return;
  // The least a step goes: over half a cell, sideways or in depth.
  const least = Math.max(field.cell / 2, ((t - end) * length) / MAX_STEPS) / length;
  const flat = Math.max(top.h ? top.w + contour : 0, bottom.h ? bottom.w + contour : 0);
  const topFlat = rise(top, Infinity);
  let before = t;
  let hit = false;
  for (let i = 0; i < 2 * MAX_STEPS; i++) {
    const d = distanceAt(field, ax + bx * t, ay + by * t);
    if (d >= 0 && within(solid, az + bz * t, d)) {
      hit = true;
      break;
    }
    if (t <= end) break;
    before = t;
    let step = least;
    if (d < 0 && lateral > 1e-9) step = Math.max(least, -d / lateral);
    else if (d < 0) break;
    else if (d > flat) {
      // Above the level front: on to its plane, or to where the bevel begins.
      const z = az + bz * t;
      const plane = bz > 0 && z > topFlat ? (z - topFlat) / bz : Infinity;
      step = Math.max(least, Math.min(plane, lateral > 1e-9 ? (d - flat) / lateral : Infinity));
      if (plane <= step) step = plane + 1e-9 / length;
    }
    t = Math.max(end, t - step);
  }
  if (!hit) return;
  let outside = before;
  let inside = t;
  for (let i = 0; i < 12 && outside > inside; i++) {
    const middle = (outside + inside) / 2;
    const d = distanceAt(field, ax + bx * middle, ay + by * middle);
    if (d >= 0 && within(solid, az + bz * middle, d)) inside = middle;
    else outside = middle;
  }
  const x = ax + bx * inside;
  const y = ay + by * inside;
  const z = az + bz * inside;
  const d = distanceAt(field, x, y);
  const e = field.cell;
  let gx = distanceAt(field, x + e, y) - distanceAt(field, x - e, y);
  let gy = distanceAt(field, x, y + e) - distanceAt(field, x, y - e);
  const long = Math.sqrt(gx * gx + gy * gy) || 1;
  gx /= long;
  gy /= long;
  view[0] = bx / length;
  view[1] = by / length;
  view[2] = bz / length;
  const tolerance = 0.75 * e;
  const onTop = z >= rise(top, d - contour) - tolerance;
  const onBottom = z <= -depth - rise(bottom, d - contour) + tolerance;
  let part = Part.Wall;
  let steep = 0;
  // A wall is what is hit from the side, within a cell of the outline.
  const walled = d < tolerance && z > -depth && z < 0 && depth > 0 && !(onTop && z > -1e-6);
  if (!walled && onTop && (!onBottom || view[2] >= 0)) {
    steep = slopeAt(top, d - contour, e);
    normal[2] = 1;
    part = d < contour ? Part.Contour : Part.Front;
  } else if (!walled && onBottom) {
    steep = slopeAt(bottom, d - contour, e);
    normal[2] = -1;
  } else {
    steep = 1;
    normal[2] = 0;
  }
  const size = Math.sqrt(steep * steep + normal[2] * normal[2]) || 1;
  normal[0] = (-steep * gx) / size;
  normal[1] = (-steep * gy) / size;
  normal[2] /= size;
  shade(normal, view, out, at);
  out[at + 7 + part] = 1;
  if (part === Part.Front) out[at + 10] = Math.max(0, z);
}

const within = ({ top, bottom, depth, contour }: Solid, z: number, d: number): boolean =>
  z <= rise(top, d - contour) + 1e-9 && z >= -depth - rise(bottom, d - contour) - 1e-9;
