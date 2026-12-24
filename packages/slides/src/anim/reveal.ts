/**
 * What of a box shows part-way through an effect that uncovers it: the filters
 * of `<p:animEffect>` (ECMA-376 19.5.3) and the slide transitions of the same
 * names. Every region is worked out in the unit box, `(0, 0)` its upper left.
 */

export interface Region {
  /** Flat `x, y` lists, one per polygon, that do not overlap; what is in any of them shows. */
  polygons: number[][];
  /** All but the polygons shows. */
  inverted?: true;
}

/**
 * Bands of blinds and columns of a checkerboard. ECMA-376 gives no count; these
 * are the defaults of the DirectX filters the names come from.
 */
const BLINDS = 10;
const CHECKER = { across: 12, down: 10 };
/** Cells along a side of a dissolve, bars of random bars, steps of a diagonal strip. */
const DISSOLVE = 40;
const BARS = 80;
const STRIPS = 16;
/** Corners of what stands for a circle. */
const ARC = 64;

const rect = (x: number, y: number, w: number, h: number): number[] => [x, y, x + w, y, x + w, y + h, x, y + h];
const FULL: Region = { polygons: [rect(0, 0, 1, 1)] };

/** `0 … n - 1` in an order that looks random and never changes. */
const orders = new Map<number, Uint32Array>();
export function shuffled(n: number): Uint32Array {
  let order = orders.get(n);
  if (order) return order;
  order = Uint32Array.from({ length: n }, (_, i) => i);
  let seed = 0x2545f491;
  for (let i = n - 1; i > 0; i--) {
    seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x297a2d39;
    const j = (seed >>> 0) % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  orders.set(n, order);
  return order;
}

/** Turn a region described across the box into one described down it. */
const turned = (polygons: number[][]): number[][] =>
  polygons.map((p) => p.map((_, i) => p[i % 2 ? i - 1 : i + 1]));

/** A circular sector from the middle, clockwise from the top, reaching past every corner. */
function sector(from: number, to: number): number[] {
  const out = [0.5, 0.5];
  const steps = Math.max(1, Math.ceil(((to - from) / (2 * Math.PI)) * ARC));
  for (let i = 0; i <= steps; i++) {
    const a = from + ((to - from) * i) / steps;
    out.push(0.5 + 2 * Math.sin(a), 0.5 - 2 * Math.cos(a));
  }
  return out;
}

/** A shape about the middle that grows (`out`) or closes in on it. */
function centred(p: number, inward: boolean, shape: (size: number) => number[][]): Region {
  return inward ? { polygons: shape(1 - p), inverted: true } : { polygons: shape(p) };
}

const DIAGONALS = new Map<string, readonly [x: 0 | 1, y: 0 | 1]>([
  // The corner a strip moves to.
  ['downleft', [0, 1]],
  ['downright', [1, 1]],
  ['upleft', [0, 0]],
  ['upright', [1, 0]],
]);

/**
 * The region `name(argument)` has uncovered after the share `p`, or `undefined`
 * for a name that uncovers nothing we know of.
 */
export function revealRegion(name: string, argument: string, share: number): Region | undefined {
  const p = Math.max(0, Math.min(1, share));
  const arg = argument.toLowerCase();
  const inward = arg.startsWith('in');
  switch (name.toLowerCase()) {
    case 'wipe': {
      if (arg === 'left' || arg === '') return { polygons: [rect(0, 0, p, 1)] };
      if (arg === 'right') return { polygons: [rect(1 - p, 0, p, 1)] };
      if (arg === 'up') return { polygons: [rect(0, 0, 1, p)] };
      return arg === 'down' ? { polygons: [rect(0, 1 - p, 1, p)] } : undefined;
    }
    case 'barn': {
      const halves = inward
        ? [rect(0, 0, p / 2, 1), rect(1 - p / 2, 0, p / 2, 1)]
        : [rect(0.5 - p / 2, 0, p, 1)];
      return { polygons: arg.endsWith('horizontal') ? turned(halves) : halves };
    }
    case 'blinds': {
      const bands = Array.from({ length: BLINDS }, (_, i) => rect(i / BLINDS, 0, p / BLINDS, 1));
      return { polygons: arg === 'vertical' ? bands : turned(bands) };
    }
    case 'checkerboard': {
      const down = arg === 'down';
      const [along, rows] = down ? [CHECKER.down, CHECKER.across] : [CHECKER.across, CHECKER.down];
      const w = 2 / along;
      const cells: number[][] = [];
      for (let r = 0; r < rows; r++) {
        // Every other row starts half a square pair further on.
        for (let c = r % 2 ? -0.5 : 0; c < along / 2; c++) {
          const from = Math.max(0, c * w);
          const to = Math.min(1, (c + p) * w);
          if (to > from) cells.push(rect(from, r / rows, to - from, 1 / rows));
        }
      }
      return { polygons: down ? turned(cells) : cells };
    }
    case 'box':
      return centred(p, inward, (s) => [rect(0.5 - s / 2, 0.5 - s / 2, s, s)]);
    case 'plus':
      return centred(p, inward, (s) => {
        const [a, b] = [0.5 - s / 2, 0.5 + s / 2];
        // One outline: what overlaps would show again when inverted.
        return [[a, 0, b, 0, b, a, 1, a, 1, b, b, b, b, 1, a, 1, a, b, 0, b, 0, a, a, a]];
      });
    case 'diamond':
      return centred(p, inward, (s) => [[0.5, 0.5 - s, 0.5 + s, 0.5, 0.5, 0.5 + s, 0.5 - s, 0.5]]);
    case 'circle':
      return centred(p, inward, (s) => {
        const r = s * Math.SQRT1_2;
        return [Array.from({ length: ARC * 2 }, (_, i) => {
          const a = (Math.floor(i / 2) / ARC) * 2 * Math.PI;
          return 0.5 + r * (i % 2 ? Math.sin(a) : Math.cos(a));
        })];
      });
    case 'wedge':
      return p >= 1 ? FULL : { polygons: [sector(-Math.PI * p, Math.PI * p)] };
    case 'wheel':
    case 'wheelreverse': {
      const spokes = Math.max(1, Math.min(8, Math.round(Number(arg)) || 1));
      if (p >= 1) return FULL;
      const turn = (2 * Math.PI) / spokes;
      const back = name.toLowerCase() === 'wheelreverse';
      return {
        polygons: Array.from({ length: spokes }, (_, i) =>
          back ? sector(turn * (i + 1 - p), turn * (i + 1)) : sector(turn * i, turn * (i + p))),
      };
    }
    case 'randombar': {
      const count = Math.round(p * BARS);
      const bars = Array.from(shuffled(BARS).subarray(0, count), (i) => rect(i / BARS, 0, 1 / BARS, 1));
      return { polygons: arg === 'vertical' ? bars : turned(bars) };
    }
    case 'dissolve': {
      const cells = DISSOLVE * DISSOLVE;
      return {
        polygons: Array.from(shuffled(cells).subarray(0, Math.round(p * cells)), (i) =>
          rect((i % DISSOLVE) / DISSOLVE, Math.floor(i / DISSOLVE) / DISSOLVE, 1 / DISSOLVE, 1 / DISSOLVE)),
      };
    }
    case 'strips': {
      const to = DIAGONALS.get(arg);
      if (!to) return undefined;
      // A staircase that starts at the corner across from the one it moves to.
      const rows = Array.from({ length: STRIPS }, (_, r) => {
        const row = to[1] ? r : STRIPS - 1 - r;
        const w = Math.max(0, Math.min(1, 2 * p - row / STRIPS));
        return rect(to[0] ? 0 : 1 - w, r / STRIPS, w, 1 / STRIPS);
      });
      return { polygons: rows };
    }
    default:
      return undefined;
  }
}

/** The same region as seen when the effect takes the box away. */
export function coverRegion(region: Region): Region {
  return region.inverted ? { polygons: region.polygons } : { polygons: region.polygons, inverted: true };
}
