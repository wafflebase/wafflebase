/** Packs a tiny synthetic font the way MicroType Express does. */
import { buildSfnt } from './synthetic-font';

interface Node {
  parent?: Node;
  kids?: [Node, Node];
  symbol?: number;
  weight: number;
}

/** The adaptive Huffman code of the compressor, as nodes in a list. */
class Encoder {
  private readonly nodes: Node[] = [];
  private readonly leaves: Node[] = [];

  constructor(private readonly put: (bit: number) => void, range: number) {
    for (let i = 1; i < range * 2; i++) this.nodes.push({ weight: 1 });
    this.nodes.forEach((node, i) => {
      if (i + 1 < range) {
        node.kids = [this.nodes[i * 2 + 1], this.nodes[i * 2 + 2]];
        node.kids.forEach((kid) => (kid.parent = node));
      } else {
        node.symbol = i + 1 - range;
        this.leaves[node.symbol] = node;
      }
    });
    const total = (node: Node): number =>
      (node.weight = node.kids ? total(node.kids[0]) + total(node.kids[1]) : 1);
    total(this.nodes[0]);
    const first =
      range > 256
        ? [256, 257, ...Array<number>(12).fill(range - 3), ...Array<number>(6).fill(range - 2)]
        : [...this.leaves.keys(), ...this.leaves.keys()];
    first.forEach((symbol) => this.count(this.leaves[symbol]));
  }

  write(symbol: number): void {
    const path: number[] = [];
    for (let n = this.leaves[symbol]; n.parent; n = n.parent) path.unshift(n.parent.kids!.indexOf(n));
    path.forEach(this.put);
    this.count(this.leaves[symbol]);
  }

  private count(leaf: Node): void {
    for (let node: Node | undefined = leaf; node; node = node.parent) {
      const at = this.nodes.indexOf(node);
      const first = this.nodes.findIndex((n) => n.weight === node!.weight);
      if (first > 0 && first !== at) {
        // Both change places in the tree and in the list.
        const other = this.nodes[first];
        const [p, q]: Node[] = [node.parent!, other.parent!];
        const [i, j] = [p.kids!.indexOf(node), q.kids!.indexOf(other)];
        [p.kids![i], q.kids![j]] = [other, node];
        [node.parent, other.parent] = [q, p];
        [this.nodes[at], this.nodes[first]] = [other, node];
      }
      node.weight++;
    }
  }
}

function packLz(bytes: Uint8Array, runs: boolean): Uint8Array {
  const bits: number[] = [];
  const put = (bit: number): void => void bits.push(bit);
  put(runs ? 1 : 0);
  const [distances, lengths] = [new Encoder(put, 8), new Encoder(put, 8)];
  for (let i = 23; i >= 0; i--) put((bytes.length >> i) & 1);
  let ranges = 1;
  while (8 ** ranges < bytes.length) ranges++;
  const symbols = new Encoder(put, 256 + 8 * ranges + 3);

  const history: number[] = [];
  for (let k = 0; k < 32; k++) for (let j = 0; j < 96; j++) history.push(k, j);
  for (let j = 0; j < 256; j++) history.push(j, j, j, j);
  const start = history.length;
  history.push(...bytes);
  for (let at = start; at < history.length; ) {
    let [length, from] = [0, 0];
    const reach = Math.min(8 ** ranges, at);
    for (let i = at - 1; i >= at - reach; i--) {
      let n = 0;
      while (at + n < history.length && history[i + n] === history[at + n]) n++;
      // The distance is counted from the end of the copied piece.
      if (n > length && at - i - n + 1 > 0) [length, from] = [n, i];
    }
    const distance = at - from - length + 1;
    const coded = length - (distance >= 512 ? 3 : 2);
    const dup = [2, 4, 6].findIndex((back) => history[at] === history[at - back]);
    if (length > 0 && coded >= 0) {
      const groups = [coded & 3];
      for (let v = coded >> 2; v; v >>= 2) groups.unshift(v & 3);
      const marked = groups.map((g, i) => g | (i < groups.length - 1 ? 4 : 0));
      const digits = [(distance - 1) & 7];
      for (let v = (distance - 1) >> 3; v; v >>= 3) digits.unshift(v & 7);
      symbols.write(256 + (digits.length - 1) * 8 + marked[0]);
      marked.slice(1).forEach((g) => lengths.write(g));
      digits.forEach((d) => distances.write(d));
      at += length;
    } else {
      symbols.write(dup >= 0 ? 256 + 8 * ranges + dup : history[at]);
      at++;
    }
  }
  const out = new Uint8Array(Math.ceil(bits.length / 8));
  bits.forEach((bit, i) => (out[i >> 3] |= bit << (7 - (i & 7))));
  return out;
}

/** The three streams, `tables` optionally with runs of equal bytes packed. */
export function packMtx(tables: Uint8Array, pushed: number[], code: number[], runs = false): Uint8Array {
  let first = tables;
  if (runs) {
    const mark = 0xfe;
    const packed = [mark];
    for (let i = 0; i < tables.length; ) {
      let n = 1;
      while (n < 255 && tables[i + n] === tables[i]) n++;
      if (n > 3) packed.push(mark, n, tables[i]);
      else for (let k = 0; k < n; k++) packed.push(...(tables[i] === mark ? [mark, 0] : [tables[i]]));
      i += n;
    }
    first = Uint8Array.from(packed);
  }
  const streams = [packLz(first, runs), ...[pushed, code].map((s) => packLz(Uint8Array.from(s), false))];
  const offsets = [10 + streams[0].length, 10 + streams[0].length + streams[1].length];
  const u24 = (v: number): number[] => [v >> 16, (v >> 8) & 255, v & 255];
  return Uint8Array.from([3, ...u24(0x7fffff), ...offsets.flatMap(u24), ...streams.flatMap((s) => [...s])]);
}

/**
 * The first stream of a font with an empty glyph, a triangle whose program
 * pushes two values, and a composite of it. With `bare`, two composites come
 * first that flag a program and have none: another composite follows one, and
 * the triangle the other.
 */
export function buildCompactFont(bare = false): { tables: Uint8Array; points: number[][] } {
  const head = new Uint8Array(54);
  const maxp = Uint8Array.from([0, 1, 0, 0, 0, bare ? 5 : 3]);
  const os2 = buildSfnt().subarray(28);
  const cvt = [0, 4, 10, 238, 0xff, 0x00, 249, 5, 240, 1];
  const points = [[0, 0], [300, 0], [300, -700]];
  const glyf = [
    [0, 0],
    ...(bare ? [1, 2].map(() => [0xff, 0xff, 0, 0, 0xfd, 0x44, 1, 44, 0, 0, 1, 2, 0, 3, 5, 6]) : []),
    // One contour that ends at point 2, flags and steps: (0, +0), (+300, 0) off
    // the curve, (0, -700). Then the program: 2 pushed, 1 of code. The order is
    // that of fonts PowerPoint embeds; do not derive it from the reader.
    [0, 1, 2, 1, 0x80 | 13, 4, 0, 44, 188, 2, 1],
    [0xff, 0xff, 0, 0, 0xfd, 0x44, 1, 44, 0, 0, 0, 2, 0, 1, 5, 6],
  ].flat();
  const parts: Array<[string, Uint8Array]> = [
    ['OS/2', os2],
    ['cvt ', Uint8Array.from(cvt)],
    ['glyf', Uint8Array.from(glyf)],
    ['head', head],
    ['maxp', maxp],
    ['loca', new Uint8Array(0)],
  ];
  let at = 12 + parts.length * 16;
  const out = new Uint8Array(at + parts.reduce((n, [, b]) => n + b.length, 0));
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x00010000);
  view.setUint16(4, parts.length);
  parts.forEach(([tag, bytes], i) => {
    out.set(new TextEncoder().encode(tag), 12 + i * 16);
    view.setUint32(12 + i * 16 + 8, tag === 'loca' ? 0 : at);
    view.setUint32(12 + i * 16 + 12, bytes.length);
    out.set(bytes, at);
    at += bytes.length;
  });
  return { tables: out, points };
}
