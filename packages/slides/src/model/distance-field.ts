/** Signed distance to an outline on a grid: positive inside, negative outside. No DOM here. */

export type Points = ReadonlyArray<{ x: number; y: number }>;

export type DistanceField = {
  /** Where cell (0, 0) has its center, and the pitch of the grid. */
  x: number;
  y: number;
  cell: number;
  cols: number;
  rows: number;
  distance: Float32Array;
};

type Box = { x0: number; y0: number; x1: number; y1: number };

export function boundsOf(loops: readonly Points[]): Box | undefined {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const loop of loops) for (const { x, y } of loop) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return Number.isFinite(x1 - x0 + y1 - y0) ? { x0, y0, x1, y1 } : undefined;
}

/** What a field may cost: about 60 ms. A shape past it gets a coarser grid. */
const MAX_WORK = 6e6;

/** How the edge of the solid lies to the outline. */
export type Rim = {
  /** Outside it by this much, as the line around a shape is. */
  grow?: number;
  /** Just that line is there, and nothing within. */
  hollow?: boolean;
  /** Areas that are there too, such as the heads of a line. */
  areas?: readonly Points[];
};

/** The field of closed polygons, `margin` beyond them, exact to `reach` within. */
export function polygonField(
  loops: readonly Points[],
  options: { evenodd?: boolean; cell: number; reach: number; margin: number; maxCells: number } & Rim,
): DistanceField | undefined {
  const { evenodd = false, cell: wanted, reach: within, margin: beyond, maxCells, grow = 0, hollow = false, areas } = options;
  if (areas?.length) return joined(loops, areas, options);
  const [reach, margin] = [within + grow, beyond + grow];
  const box = boundsOf(loops);
  if (!box || !(wanted > 0)) return undefined;
  const [w, h] = [box.x1 - box.x0 + 2 * margin, box.y1 - box.y0 + 2 * margin];
  let work = 0;
  eachEdge(loops, (ax, ay, bx, by) => {
    work += (Math.abs(bx - ax) + 2 * reach) * (Math.abs(by - ay) + 2 * reach);
  });
  const cell = Math.max(wanted, Math.sqrt((w * h) / maxCells), Math.sqrt(work / MAX_WORK));
  const [cols, rows] = [Math.ceil(w / cell) + 2, Math.ceil(h / cell) + 2];
  if (!(cols * rows <= maxCells * 2 + 1000)) return undefined;
  const [x, y] = [box.x0 - margin, box.y0 - margin];
  const distance = new Float32Array(cols * rows).fill(reach * reach);
  eachEdge(loops, (ax, ay, bx, by) => {
    const [dx, dy] = [bx - ax, by - ay];
    const long = dx * dx + dy * dy;
    const c0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach - x) / cell));
    const c1 = Math.min(cols - 1, Math.ceil((Math.max(ax, bx) + reach - x) / cell));
    const r0 = Math.max(0, Math.floor((Math.min(ay, by) - reach - y) / cell));
    const r1 = Math.min(rows - 1, Math.ceil((Math.max(ay, by) + reach - y) / cell));
    for (let r = r0; r <= r1; r++) {
      const py = y + r * cell - ay;
      for (let c = c0, i = r * cols + c0; c <= c1; c++, i++) {
        const px = x + c * cell - ax;
        const t = long > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy) / long)) : 0;
        const [ex, ey] = [px - t * dx, py - t * dy];
        const d = ex * ex + ey * ey;
        if (d < distance[i]) distance[i] = d;
      }
    }
  });
  const crossings: Array<{ x: number; turn: number }>[] = Array.from({ length: rows }, () => []);
  eachEdge(loops, (ax, ay, bx, by) => {
    if (ay === by) return;
    const [top, bottom] = ay < by ? [ay, by] : [by, ay];
    for (let r = Math.max(0, Math.ceil((top - y) / cell)); r < rows; r++) {
      const at = y + r * cell;
      if (at >= bottom) break;
      crossings[r].push({ x: ax + ((at - ay) / (by - ay)) * (bx - ax), turn: ay < by ? 1 : -1 });
    }
  });
  for (let r = 0; r < rows; r++) {
    const row = crossings[r].sort((a, b) => a.x - b.x);
    let next = 0;
    let turns = 0;
    for (let c = 0, i = r * cols; c < cols; c++, i++) {
      const at = x + c * cell;
      while (next < row.length && row[next].x <= at) turns += evenodd ? 1 : row[next].turn, next++;
      const d = Math.sqrt(distance[i]);
      distance[i] = hollow ? grow - d : grow + ((evenodd ? turns % 2 : turns) ? d : -d);
    }
  }
  return { x, y, cell, cols, rows, distance };
}

/** What is in either of two fields. */
function joined(
  loops: readonly Points[], areas: readonly Points[], options: Parameters<typeof polygonField>[1],
): DistanceField | undefined {
  const [a, b] = [boundsOf(loops), boundsOf(areas)];
  // So far do the areas lie beyond the loops.
  const more = a && b ? Math.max(0, a.x0 - b.x0, a.y0 - b.y0, b.x1 - a.x1, b.y1 - a.y1) : 0;
  const field = polygonField(loops, { ...options, areas: undefined, margin: options.margin + more });
  const other = polygonField(areas, { ...options, areas: undefined, grow: 0, hollow: false });
  if (!field || !other) return field ?? other;
  const { x, y, cell, cols, distance } = field;
  distance.forEach((d, i) => {
    distance[i] = Math.max(d, distanceAt(other, x + (i % cols) * cell, y + Math.floor(i / cols) * cell));
  });
  return field;
}

/**
 * The field of whatever was painted, from the opacity (0..255) of its pixels.
 * The exact Euclidean distance transform of Felzenszwalb and Huttenlocher; a
 * half covered pixel lies on the edge.
 */
export function alphaField(
  alpha: (pixel: number) => number,
  { x, y, cell, cols, rows }: Omit<DistanceField, 'distance'>,
): DistanceField {
  const inside = new Float64Array(cols * rows);
  const outside = new Float64Array(cols * rows);
  for (let i = 0; i < cols * rows; i++) {
    // Where bent text was put together, its inside is not quite opaque.
    const past = Math.min(1, alpha(i) / 230) - 0.5;
    outside[i] = past >= 0.5 ? 0 : past <= -0.5 ? 1e12 : Math.max(0, -past) ** 2;
    inside[i] = past >= 0.5 ? 1e12 : past <= -0.5 ? 0 : Math.max(0, past) ** 2;
  }
  squaredDistance(inside, cols, rows);
  squaredDistance(outside, cols, rows);
  const distance = new Float32Array(cols * rows);
  // Pixels count from their middle, the edge is half a pixel on.
  for (let i = 0; i < distance.length; i++) {
    const d = Math.sqrt(Math.min(inside[i], 1e10)) - Math.sqrt(Math.min(outside[i], 1e10));
    distance[i] = (Math.abs(d) >= 1 ? d - Math.sign(d) / 2 : d) * cell;
  }
  return { x, y, cell, cols, rows, distance: soften(distance, cols, rows) };
}

/** Even out the steps of the pixels, which would show as grooves in the light. */
function soften(d: Float32Array, cols: number, rows: number): Float32Array {
  const out = d.slice();
  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1, i = r * cols + 1; c < cols - 1; c++, i++) {
      out[i] = (4 * d[i] + 2 * (d[i - 1] + d[i + 1] + d[i - cols] + d[i + cols]) +
        d[i - cols - 1] + d[i - cols + 1] + d[i + cols - 1] + d[i + cols + 1]) / 16;
    }
  }
  return out;
}

function squaredDistance(f: Float64Array, cols: number, rows: number): void {
  const n = Math.max(cols, rows);
  const [line, at, from] = [new Float64Array(n), new Int32Array(n), new Float64Array(n + 1)];
  const pass = (start: number, step: number, count: number) => {
    for (let q = 0; q < count; q++) line[q] = f[start + q * step];
    let k = 0;
    at[0] = 0;
    from[0] = -Infinity;
    from[1] = Infinity;
    for (let q = 1; q < count; q++) {
      const cross = (p: number) => (line[q] + q * q - line[p] - p * p) / (2 * (q - p));
      let s = cross(at[k]);
      while (k > 0 && s <= from[k]) s = cross(at[--k]);
      at[++k] = q;
      from[k] = s;
      from[k + 1] = Infinity;
    }
    for (let q = 0, j = 0; q < count; q++) {
      while (from[j + 1] < q) j++;
      f[start + q * step] = (q - at[j]) ** 2 + line[at[j]];
    }
  };
  for (let c = 0; c < cols; c++) pass(c, cols, rows);
  for (let r = 0; r < rows; r++) pass(r * cols, 1, cols);
}

function eachEdge(loops: readonly Points[], visit: (ax: number, ay: number, bx: number, by: number) => void): void {
  for (const loop of loops) {
    for (let i = 0; i < loop.length; i++) {
      const [a, b] = [loop[i], loop[(i + 1) % loop.length]];
      visit(a.x, a.y, b.x, b.y);
    }
  }
}

/** Distance between the cells, by its four neighbors. Outside the grid it goes on growing. */
export function distanceAt(field: DistanceField, px: number, py: number): number {
  const { x, y, cell, cols, rows, distance } = field;
  // Called millions of times: no arrays here.
  const fx = (px - x) / cell;
  const fy = (py - y) / cell;
  const cx = Math.max(0, Math.min(cols - 1.001, fx));
  const cy = Math.max(0, Math.min(rows - 1.001, fy));
  const c = Math.floor(cx);
  const r = Math.floor(cy);
  const tx = cx - c;
  const i = r * cols + c;
  const top = distance[i] + (distance[i + 1] - distance[i]) * tx;
  const bottom = distance[i + cols] + (distance[i + cols + 1] - distance[i + cols]) * tx;
  const d = top + (bottom - top) * (cy - r);
  const ox = fx - cx;
  const oy = fy - cy;
  return ox || oy ? Math.min(d, 0) - Math.sqrt(ox * ox + oy * oy) * cell : d;
}
