import { attr, attrInt, child, children } from '../xml';
import { maxDepth, presKey, select, type Data, type Point, type PresPoint } from './data';
import { settle } from './rules';

/**
 * Lays a SmartArt graphic out from its definition (`<dgm:layoutDef>`, ECMA-376
 * 21.4.2): the rules make a tree of boxes, constraints size them, and the
 * algorithm of each box places those inside it. Lengths are millimeters and
 * margins and fonts points, as constraints state them.
 */

const MAX_BOXES = 2000;
const MAX_DEPTH = 48;
/** Rules looked at, and constraints times the boxes they apply to. */
const MAX_WORK = 1_000_000;

export interface Box {
  name: string;
  point: Point;
  styleLabel?: string;
  /** Of the boxes with the same style, which this is; for its color. */
  styleIndex: number;
  styleCount: number;
  alg: string;
  params: Map<string, string>;
  shape?: Element;
  /** Whose text it shows, or `undefined` when it never has any. */
  textPoints?: Point[];
  pres?: PresPoint;
  vars: Map<string, string>;
  constraints: Element[];
  rules: Element[];
  /** What rules made of values: at least or at most `to`. */
  limits: Map<string, Limit>;
  /** The same, of the rules a text has for its own box; and how many times larger they made it. */
  ownLimits: Map<string, Limit>;
  growth: Map<string, number>;
  /** Whether its content was too large for it, and whether that is left to rules. */
  overflows: boolean;
  rigid: boolean;
  parent?: Box;
  children: Box[];
  depth: number;
  /** What constraints set. */
  values: Map<string, number>;
  /** Relative to the parent until {@link layOut} is done. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Degrees clockwise. */
  rotation: number;
  /** Of a connector that no preset draws: a line, or the outline of an arrow around a circle. */
  path?: Path;
  /** Of what stands around a circle: where, in radians, and how far on the next is. */
  turn?: [at: number, step: number];
  hidden: boolean;
  /** Font sizes of the first level and those below. */
  fonts: [number, number];
}

export interface Limit {
  to: number;
  grows: boolean;
}
export interface Path {
  start: Place;
  /** Each to its last place: straight, or by a curve with two control points. */
  parts: Place[][];
  closed: boolean;
}

/** What a user may set on the whole, and what holds when nobody did (21.4.7). */
const DEFAULT_VARS: Record<string, string> = {
  dir: 'norm', orgChart: 'false', chMax: '-1', chPref: '-1', bulletEnabled: 'false', hierBranch: 'std',
  animOne: 'one', animLvl: 'none', resizeHandles: 'rel',
};
export const FONT_TYPES = new Set(['primFontSz', 'secFontSz']);
export const MARGIN_TYPES = new Set(['lMarg', 'tMarg', 'rMarg', 'bMarg']);
const isLength = (type: string): boolean => !FONT_TYPES.has(type) && !MARGIN_TYPES.has(type);

const normalized = (value: string): string => ({ '1': 'true', '0': 'false' })[value] ?? value;

class Builder {
  readonly boxes: Box[] = [];
  private work = 0;
  private readonly loops = new Map<string, Element>();
  private readonly styles = new Map<string, number>();
  constructor(private readonly data: Data, private readonly definition: Element) {
    const all = definition.getElementsByTagName('*');
    for (let i = 0; i < all.length; i++) {
      const name = all[i].localName === 'forEach' ? attr(all[i], 'name') : undefined;
      if (name && !this.loops.has(name)) this.loops.set(name, all[i]);
    }
  }

  build(): Box {
    const root = this.box(this.definition, this.data.doc, undefined, 0);
    for (const box of this.boxes) box.styleCount = this.styles.get(box.styleLabel ?? '') ?? 1;
    return root;
  }

  private spend(work = 1): void {
    if ((this.work += work) > MAX_WORK) throw new RangeError('SmartArt rules take too long');
  }

  private box(el: Element, point: Point, parent: Box | undefined, depth: number): Box {
    if (this.boxes.length >= MAX_BOXES || depth > MAX_DEPTH) throw new RangeError('SmartArt too large');
    const name = attr(el, 'name') ?? '';
    // The points of the shapes come in the order the shapes are made.
    const pres = this.data.pres.get(presKey(point.id, name))?.shift();
    const box: Box = {
      name, point, pres, parent, depth, alg: 'composite', params: new Map(), vars: new Map(), constraints: [], rules: [], children: [],
      limits: new Map(), ownLimits: new Map(), growth: new Map(), overflows: false, rigid: false,
      values: new Map(), x: 0, y: 0, w: 0, h: 0, rotation: 0, hidden: false, fonts: [0, 0], styleIndex: 0, styleCount: 1,
    };
    box.styleLabel = attr(el, 'styleLbl') ?? (pres && attr(pres.prSet, 'presStyleLbl'));
    this.boxes.push(box);
    parent?.children.push(box);
    this.run(el, point, box, depth);
    const drawn = box.shape && (attr(box.shape, 'type') ?? 'none') !== 'none';
    if (box.styleLabel && drawn) {
      box.styleIndex = this.styles.get(box.styleLabel) ?? 0;
      this.styles.set(box.styleLabel, box.styleIndex + 1);
    }
    return box;
  }

  private run(el: Element, point: Point, box: Box, depth: number): void {
    // A loop that calls itself goes down a level of the data each time.
    if (depth > MAX_DEPTH * 4) throw new RangeError('SmartArt rules too deep');
    for (const rule of children(el)) {
      this.spend();
      switch (rule.localName) {
        case 'alg':
          box.alg = attr(rule, 'type') ?? 'composite';
          box.params = new Map(children(rule, 'param').map((p) => [attr(p, 'type') ?? '', attr(p, 'val') ?? '']));
          break;
        case 'shape': box.shape = rule; break;
        case 'presOf': box.textPoints = select(this.data, point, rule); break;
        case 'constrLst':
        case 'ruleLst': {
          const constraints = rule.localName === 'constrLst';
          const list = children(rule, constraints ? 'constr' : 'rule');
          this.spend(list.length);
          for (const r of list) (constraints ? box.constraints : box.rules).push(r);
          break;
        }
        case 'varLst': {
          const saved = box.pres && child(box.pres.prSet, 'presLayoutVars');
          for (const list of [rule, saved]) {
            for (const v of list ? children(list) : []) box.vars.set(v.localName, attr(v, 'val') ?? DEFAULT_VARS[v.localName] ?? 'true');
          }
          break;
        }
        case 'forEach': {
          const loop = this.loops.get(attr(rule, 'ref') ?? '') ?? rule;
          for (const next of select(this.data, point, loop)) this.run(loop, next, box, depth + 1);
          break;
        }
        case 'choose': {
          const branch = children(rule).find((c) => c.localName === 'else' || (c.localName === 'if' && this.holds(c, point, box)));
          if (branch) this.run(branch, point, box, depth + 1);
          break;
        }
        case 'layoutNode': this.box(rule, point, box, box.depth + 1); break;
      }
    }
  }

  private holds(test: Element, point: Point, box: Box): boolean {
    this.spend();
    const wanted = normalized(attr(test, 'val') ?? '');
    let actual: string;
    if (attr(test, 'func') === 'var') {
      const name = attr(test, 'arg') ?? '';
      let from: Box | undefined = box;
      while (from && !from.vars.has(name)) from = from.parent;
      actual = normalized(from?.vars.get(name) ?? DEFAULT_VARS[name] ?? '');
    } else actual = String(this.measure(test, point));
    const [a, b] = [Number(actual), Number(wanted)];
    const numeric = actual !== '' && wanted !== '' && !Number.isNaN(a) && !Number.isNaN(b);
    switch (attr(test, 'op')) {
      case 'equ': return numeric ? a === b : actual === wanted;
      case 'neq': return numeric ? a !== b : actual !== wanted;
      case 'gt': return a > b;
      case 'lt': return a < b;
      case 'gte': return a >= b;
      case 'lte': return a <= b;
      default: return false;
    }
  }

  private measure(test: Element, point: Point): number {
    const points = select(this.data, point, test);
    this.spend(points.length);
    const func = attr(test, 'func');
    if (func === 'cnt') return points.length;
    if (func === 'maxDepth') return Math.max(0, maxDepth(this.data, points) - point.depth);
    const first = points[0];
    if (!first) return 0;
    if (func === 'depth') return first.depth;
    const alike = (first.parent?.children ?? [first]).filter((p) =>
      ['parTrans', 'sibTrans'].includes(first.type) ? p.type === first.type : p.type === 'node' || p.type === 'asst',
    );
    const at = alike.indexOf(first);
    switch (func) {
      case 'pos': return at + 1;
      case 'revPos': return alike.length - at;
      case 'posEven': return at % 2;
      case 'posOdd': return (at + 1) % 2;
      default: return 0;
    }
  }
}

/** Boxes of which a value is the same: each set of `op="equ"`. */
export interface Group {
  type: string;
  boxes: Box[];
}

/** A value as rules left it. */
function limited(box: Box, type: string, value: number): number {
  let v = value * (box.growth.get(type) ?? 1);
  for (const limit of [box.limits.get(type), box.ownLimits.get(type)]) {
    if (limit) v = limit.grows ? Math.max(v, limit.to) : Math.min(v, limit.to);
  }
  return v;
}

export class Constraints {
  groups: Group[] = [];
  work = 0;

  /** From the top, so what a box says of those inside is known when they speak. */
  evaluate(boxes: readonly Box[]): void {
    this.groups = [];
    this.work = 0;
    const late: Array<[Box, Element]> = [];
    for (const box of boxes) {
      this.keepAspect(box);
      for (const constraint of box.constraints) {
        if (!this.apply(box, constraint, false)) late.push([box, constraint]);
      }
    }
    for (const [box, constraint] of late) this.apply(box, constraint, true);
    // Rules may also be about a size no constraint is.
    for (const box of boxes) {
      for (const type of ['w', 'h'] as const) {
        if (!box.values.has(type) && (box.limits.has(type) || box.growth.has(type))) box.values.set(type, limited(box, type, size(box, type)));
      }
    }
  }

  /** `ar` makes a composite the largest box of that shape its size has room for. */
  private keepAspect(box: Box): void {
    const ratio = box.alg === 'composite' ? Number(box.params.get('ar')) : 0;
    if (!(ratio > 0)) return;
    const [w, h] = [size(box, 'w'), size(box, 'h')];
    if (!(w > 0 && h > 0)) return;
    box.values.set('w', Math.min(w, h * ratio));
    box.values.set('h', Math.min(h, w / ratio));
  }

  targets(box: Box, how: string, name: string, type: string): Box[] {
    if (how === 'self') return [box];
    const out: Box[] = [];
    const visit = (parent: Box): void => {
      for (const c of parent.children) {
        if (++this.work > MAX_WORK) throw new RangeError('SmartArt constraints take too long');
        if ((!name || c.name === name) && isOfType(c, type)) out.push(c);
        if (how === 'des') visit(c);
      }
    };
    visit(box);
    return out;
  }

  /** `false` when what it refers to has no value yet. */
  private apply(box: Box, el: Element, last: boolean): boolean {
    const get = (name: string, absent: string): string => attr(el, name) ?? absent;
    const type = get('type', 'none');
    const refType = get('refType', 'none');
    const targets = this.targets(box, get('for', 'self'), get('forName', ''), get('ptType', 'all'));
    const op = get('op', 'none');
    if (op === 'equ' && targets.length > 0) this.groups.push({ type, boxes: targets });
    if (targets.length === 0) return true;

    let value: number;
    if (refType !== 'none') {
      const from = this.targets(box, get('refFor', 'self'), get('refForName', ''), get('refPtType', 'all'))[0];
      if (!from) return true;
      const known = valueOf(from, refType, last);
      if (known === undefined) return last;
      value = known * Number(get('fact', '1'));
      if (op === 'equ' && FONT_TYPES.has(type) && FONT_TYPES.has(refType)) this.groups.push({ type, boxes: [from, ...targets] });
    } else if (attr(el, 'val') !== undefined) value = Number(attr(el, 'val'));
    else return true;
    if (!Number.isFinite(value) || Math.abs(value) > 1e7) return true;
    for (const target of targets) {
      const known = target.values.get(type);
      if (op === 'gte' && known !== undefined && known >= value) continue;
      if (op === 'lte' && known !== undefined && known <= value) continue;
      target.values.set(type, limited(target, type, value));
    }
    return true;
  }

  /** The margins of a box, whose font is only now known, and the gaps around a connector. */
  own(box: Box, wanted: (type: string) => boolean): void {
    for (const el of box.constraints) {
      if ((attr(el, 'for') ?? 'self') === 'self' && wanted(attr(el, 'type') ?? '')) this.apply(box, el, true);
    }
  }
}

const isOfType = ({ point: { type } }: Box, wanted: string): boolean =>
  wanted === 'all' || (wanted === 'node' ? type === 'node' || type === 'asst' : wanted === 'nonAsst' || wanted === 'norm' ? type === 'node' : type === wanted);

/** A box without a size of its own has its parent's. */
export function size(box: Box, type: 'w' | 'h'): number {
  for (let b: Box | undefined = box; b; b = b.parent) {
    const v = b.values.get(type);
    if (v !== undefined) return v;
  }
  return 0;
}

export function valueOf(box: Box, type: string, last: boolean): number | undefined {
  const own = box.values.get(type);
  if (own !== undefined) return own;
  const inherited = (): boolean => last || !box.parent || !hasOwnRule(box, type);
  switch (type) {
    case 'w': case 'h': return inherited() ? size(box, type) : undefined;
    case 'r': return last ? (box.values.get('l') ?? 0) + size(box, 'w') : undefined;
    case 'b': return last ? (box.values.get('t') ?? 0) + size(box, 'h') : undefined;
    case 'l': case 't': return last ? 0 : undefined;
    // 21.4.7.21: the size of what is not on the first level.
    case 'secFontSz': {
      const first = box.values.get('primFontSz');
      return first === undefined ? undefined : first * SECOND_LEVEL;
    }
    default: return undefined;
  }
}
const hasOwnRule = (box: Box, type: string): boolean => box.constraints.some((c) => attr(c, 'type') === type && (attr(c, 'for') ?? 'self') === 'self');

/** Second level text is 78% of the first. */
export const SECOND_LEVEL = 0.78;

// --- algorithms ---

/** Make a box and all in it smaller, fonts and margins aside. */
function scale(box: Box, s: number): void {
  if (s === 1) return;
  for (const [type, value] of box.values) if (isLength(type)) box.values.set(type, value * s);
  for (const key of ['x', 'y', 'w', 'h'] as const) box[key] *= s;
  for (const c of box.children) scale(c, s);
}

const isGap = (box: Box): boolean => box.alg === 'sp';
const isLink = (box: Box): boolean => box.alg === 'conn';
const isAlong = (direction: string | undefined): boolean => direction === 'fromT' || direction === 'fromB';

/** Give every box its size, and its place in the one around it. */
function arrange(box: Box): void {
  const [w, h] = [box.values.get('w'), box.values.get('h')];
  // What has rules for its size is laid out in it; what has none is as large as its content.
  const grows = ['lin', 'snake', 'hierRoot', 'hierChild'].includes(box.alg) && box.children.length > 0;
  box.w = w ?? (grows ? 0 : size(box, 'w'));
  box.h = h ?? (grows ? 0 : size(box, 'h'));
  const custom = (name: string): number => (box.pres && attrInt(box.pres.prSet, name)) ?? 0;
  if (custom('custScaleX') > 0) box.w *= custom('custScaleX') / 100_000;
  if (custom('custScaleY') > 0) box.h *= custom('custScaleY') / 100_000;
  if (box.children.length === 0) return;
  for (const c of box.children) arrange(c);

  if (box.alg === 'composite') compose(box);
  else if (box.alg === 'pyra') stackPyramid(box);
  else {
    const place = { lin: line, snake, cycle, hierRoot, hierChild }[box.alg];
    if (place) fit(box, place, w !== undefined, h !== undefined);
    else compose(box);
  }
  for (const c of box.children) {
    const moved = (axis: 'X' | 'Y'): number =>
      c.pres ? ((attrInt(c.pres.prSet, `custLinFact${axis}`) ?? 0) + (attrInt(c.pres.prSet, `custLinFactNeighbor${axis}`) ?? 0)) / 100_000 : 0;
    c.x += moved('X') * c.w;
    c.y += moved('Y') * c.h;
  }
}

/** Place the content, shrink it until it fits, and align it. */
function fit(box: Box, place: (box: Box) => void, fixedW: boolean, fixedH: boolean): void {
  place(box);
  const extent = (): { l: number; t: number; w: number; h: number } => {
    const shown = box.children.filter((c) => !isLink(c));
    const l = Math.min(...shown.map((c) => c.x));
    const t = Math.min(...shown.map((c) => c.y));
    return { l, t, w: Math.max(...shown.map((c) => c.x + c.w)) - l, h: Math.max(...shown.map((c) => c.y + c.h)) - t };
  };
  let content = extent();
  if (!Number.isFinite(content.w) || !Number.isFinite(content.h)) return;
  if (!fixedW) box.w = content.w;
  if (!fixedH) box.h = content.h;
  const s = Math.min(1, content.w > 0 ? box.w / content.w : 1, content.h > 0 ? box.h / content.h : 1);
  box.overflows = s < 1 - 1e-6;
  // To make everything smaller is what is left when no rule helps.
  if (s < 1 && !box.rigid) {
    for (const c of box.children) scale(c, s);
    content = extent();
  }
  const [across, down] = [box.params.get('horzAlign') ?? 'ctr', box.params.get('vertAlign') ?? 'mid'];
  const dx = { l: 0, r: box.w - content.w }[across] ?? (box.w - content.w) / 2;
  const dy = { t: 0, b: box.h - content.h }[down] ?? (box.h - content.h) / 2;
  for (const c of box.children) {
    c.x += dx - content.l;
    c.y += dy - content.t;
  }
}

/** 21.4.7.1 composite: everything where its constraints say. */
function compose(box: Box): void {
  for (const c of box.children) {
    const at = (near: string, middle: string, far: string, own: number, room: number): number => {
      const v = (type: string): number | undefined => {
        const value = c.values.get(type);
        return value === undefined ? undefined : value + (c.values.get(`${type}Off`) ?? 0);
      };
      const [n, m, f] = [v(near), v(middle), v(far)];
      return n ?? (m !== undefined ? m - own / 2 : f !== undefined ? f - own : (room - own) / 2);
    };
    c.x = at('l', 'ctrX', 'r', c.w, box.w);
    c.y = at('t', 'ctrY', 'b', c.h, box.h);
  }
}

/** lin: one after the other. */
function line(box: Box): void {
  const direction = box.params.get('linDir') ?? 'fromL';
  const down = isAlong(direction);
  const [near, far] = down ? ['l', 'r'] : ['t', 'b'];
  const align = box.params.get(down ? 'nodeHorzAlign' : 'nodeVertAlign') ?? 'ctr';
  const across = Math.max(...box.children.filter((c) => !isGap(c) && !isLink(c)).map((c) => (down ? c.w : c.h)), 0);
  let at = 0;
  const order = direction === 'fromR' || direction === 'fromB' ? [...box.children].reverse() : box.children;
  for (const c of order) {
    // A connector that states no length only links; it takes no room.
    const along = isLink(c) && c.values.get(down ? 'h' : 'w') === undefined ? 0 : down ? c.h : c.w;
    const room = across - (down ? c.w : c.h);
    const off = align === near ? 0 : align === far ? room : room / 2;
    [c.x, c.y] = down ? [off, at] : [at, off];
    at += along;
  }
}

/** snake: in lines, as many as let the boxes be largest. */
function snake(box: Box): void {
  const { params } = box;
  const byColumn = params.get('flowDir') === 'col';
  const nodes = box.children.filter((c) => !isGap(c) && !isLink(c));
  const spacer = box.children.find((c) => isGap(c) || isLink(c));
  if (nodes.length === 0) return;
  const [along, across] = byColumn ? (['h', 'w'] as const) : (['w', 'h'] as const);
  const gap = spacer ? spacer[along] : 0;
  const between = box.values.get('sp') ?? 0;
  const long = Math.max(...nodes.map((c) => c[along]));
  const thick = Math.max(...nodes.map((c) => c[across]));
  const [roomAlong, roomAcross] = [size(box, along), size(box, across)];
  const fixed = params.get('bkpt') === 'fixed' ? Number(params.get('bkPtFixedVal')) : 0;
  let perLine = 1;
  if (fixed >= 1) perLine = Math.min(nodes.length, Math.floor(fixed));
  else {
    let best = 0;
    for (let k = 1; k <= nodes.length; k++) {
      const lines = Math.ceil(nodes.length / k);
      const s = Math.min(1, roomAlong / (k * long + (k - 1) * gap || 1), roomAcross / (lines * thick + (lines - 1) * between || 1));
      if (s > best * (1 + 1e-9)) [best, perLine] = [s, k];
    }
  }
  const corner = params.get('grDir') ?? 'tL';
  const [fromRight, fromBottom] = [/R/i.test(corner), /^b/.test(corner)];
  const lines = Math.ceil(nodes.length / perLine);
  const full = perLine * long + (perLine - 1) * gap;
  nodes.forEach((c, i) => {
    const row = Math.floor(i / perLine);
    let k = i % perLine;
    const inRow = Math.min(perLine, nodes.length - row * perLine);
    if (params.get('contDir') === 'revDir' && row % 2 === 1) k = perLine - 1 - k;
    // Only the last line can be short, and it is centered unless told not to.
    const short = params.get('off') === 'off' ? 0 : (full - (inRow * long + (inRow - 1) * gap)) / 2;
    let u = k * (long + gap) + (params.get('contDir') === 'revDir' && row % 2 === 1 ? -short : short) + (long - c[along]) / 2;
    let v = row * (thick + between) + (thick - c[across]) / 2;
    const flip = (value: number, total: number, own: number): number => total - value - own;
    if (byColumn ? fromBottom : fromRight) u = flip(u, full, c[along]);
    if (byColumn ? fromRight : fromBottom) v = flip(v, lines * thick + (lines - 1) * between, c[across]);
    [c.x, c.y] = byColumn ? [v, u] : [u, v];
  });
}

/** cycle: around a circle, the first in the middle if so wanted. */
function cycle(box: Box): void {
  const { params, values } = box;
  let nodes = box.children.filter((c) => !isGap(c) && !isLink(c));
  const middle = params.get('ctrShpMap') === 'fNode' && nodes.length > 1 ? nodes[0] : undefined;
  if (middle) nodes = nodes.slice(1);
  if (nodes.length === 0) return;
  const start = ((Number(params.get('stAng') ?? 0) || 0) * Math.PI) / 180;
  const span = ((Number(params.get('spanAng') ?? 360) || 360) * Math.PI) / 180;
  const whole = Math.abs(span) >= 2 * Math.PI - 1e-6;
  const step = nodes.length > 1 ? span / (whole ? nodes.length : nodes.length - 1) : 0;
  const angle = (i: number): number => start + i * step;
  const gap = values.get('sibSp') ?? 0;
  /** How far apart two boxes must be to touch when `[dx, dy]` leads from one to the other. */
  const touching = (a: Box, b: Box, dx: number, dy: number): number => {
    const length = Math.hypot(dx, dy) || 1;
    if (isRound(a) && isRound(b)) return (Math.max(a.w, a.h) + Math.max(b.w, b.h)) / 2;
    return Math.min(((a.w + b.w) / 2) * (length / Math.abs(dx || 1e-9)), ((a.h + b.h) / 2) * (length / Math.abs(dy || 1e-9)));
  };
  let radius = Math.abs(values.get('diam') ?? 0) / 2;
  for (let i = 0; i < nodes.length; i++) {
    const [p, q] = [angle(i), angle(i + 1)];
    const j = (i + 1) % nodes.length;
    const [dx, dy] = [Math.sin(q) - Math.sin(p), Math.cos(p) - Math.cos(q)];
    const chord = Math.hypot(dx, dy);
    if (nodes.length > 1 && (whole || j > 0) && chord > 1e-6) {
      radius = Math.max(radius, (touching(nodes[i], nodes[j], dx, dy) + gap) / chord);
    }
    if (middle) radius = Math.max(radius, touching(middle, nodes[i], Math.sin(p), Math.cos(p)) + (values.get('sp') ?? gap));
  }
  nodes.forEach((c, i) => {
    c.x = radius * Math.sin(angle(i)) - c.w / 2;
    c.y = -radius * Math.cos(angle(i)) - c.h / 2;
    c.turn = [angle(i), step];
    if (params.get('rotPath') === 'alongPath') c.rotation = (angle(i) * 180) / Math.PI;
  });
  if (middle) [middle.x, middle.y] = [-middle.w / 2, -middle.h / 2];
}

/** pyra: each a slice of one triangle. */
function stackPyramid(box: Box): void {
  const levels = box.children.filter((c) => !isGap(c) && !isLink(c));
  const upright = box.params.get('linDir') !== 'fromT';
  // The first is the tip, whether that is at the top or at the bottom.
  levels.forEach((c, i) => {
    const h = box.h / levels.length;
    const w = (box.w * (i + 1)) / levels.length;
    scaleTo(c, w, h);
    c.x = (box.w - w) / 2;
    c.y = upright ? i * h : box.h - (i + 1) * h;
    if (!upright) c.rotation = 180;
    c.values.set('pyramidInset', box.w / levels.length / 2);
  });
}

function scaleTo(box: Box, w: number, h: number): void {
  const [sx, sy] = [w / (box.w || 1), h / (box.h || 1)];
  for (const c of box.children) {
    scaleTo(c, c.w * sx, c.h * sy);
    [c.x, c.y] = [c.x * sx, c.y * sy];
  }
  [box.w, box.h] = [w, h];
}

/** hierChild: the subtrees of one parent, beside or below each other. */
function hierChild(box: Box): void {
  const direction = box.params.get('linDir') ?? 'fromL';
  const down = isAlong(direction);
  const gap = box.values.get(down ? 'sp' : 'sibSp') ?? box.values.get('sibSp') ?? 0;
  const nodes = box.children.filter((c) => !isLink(c) && !isGap(c));
  const align = box.params.get('chAlign') ?? (down ? 'l' : 't');
  const across = Math.max(...nodes.map((c) => (down ? c.w : c.h)), 0);
  let at = 0;
  for (const c of direction === 'fromR' || direction === 'fromB' ? [...nodes].reverse() : nodes) {
    const room = across - (down ? c.w : c.h);
    const off = align === 'r' || align === 'b' ? room : align === 'l' || align === 't' ? 0 : room / 2;
    [c.x, c.y] = down ? [off, at] : [at, off];
    at += (down ? c.h : c.w) + gap;
  }
}

/** The box a parent stands over: the first in it that is not only a frame for others. */
function headOf(box: Box): { x: number; y: number; w: number; h: number } {
  let [x, y] = [box.x, box.y];
  let b = box;
  while (b.alg === 'hierRoot' && b.children.length > 0) {
    b = b.children.find((c) => !isLink(c) && !isGap(c)) ?? b.children[0];
    [x, y] = [x + b.x, y + b.y];
  }
  return { x, y, w: b.w, h: b.h };
}

/** hierRoot: a parent, and its children as `hierAlign` says. */
function hierRoot(box: Box): void {
  const nodes = box.children.filter((c) => !isLink(c) && !isGap(c));
  const [root, ...rest] = nodes;
  if (!root) return;
  const gap = box.values.get('sp') ?? 0;
  // Assistants come between the two.
  const isStaff = (c: Box): boolean => c.children.some((g) => g.point.type === 'asst');
  const blocks = [...rest.filter(isStaff), ...rest.filter((c) => !isStaff(c))].filter((c) => c.w > 0 && c.h > 0 && c.children.length > 0);
  const align = box.params.get('hierAlign') ?? 'tCtrCh';
  const side = align[0]; // where the parent is: t, b, l or r
  const down = side === 't' || side === 'b';
  [root.x, root.y] = [0, 0];
  let at = (down ? root.h : root.w) + gap;
  for (const block of blocks) {
    const heads = block.children.filter((c) => !isLink(c) && !isGap(c)).map(headOf);
    const [first, last] = [heads[0], heads[heads.length - 1]];
    const from = down ? Math.min(first.x, last.x) : Math.min(first.y, last.y);
    const to = down ? Math.max(first.x + first.w, last.x + last.w) : Math.max(first.y + first.h, last.y + last.h);
    const own = down ? root.w : root.h;
    let off: number;
    // `tL`, `tR`: in from the parent's side by a share of it, as a hanging list.
    const indent = (box.values.get('alignOff') ?? 1) * own;
    if (/^[tb]L|^[lr]T/.test(align)) off = own - indent - from;
    else if (/^[tb]R|^[lr]B/.test(align)) off = indent - to;
    else if (/CtrDes$/.test(align)) off = own / 2 - (down ? block.w : block.h) / 2;
    else off = own / 2 - (from + to) / 2;
    [block.x, block.y] = down ? [off, at] : [at, off];
    at += (down ? block.h : block.w) + gap;
  }
  if (side === 'b' || side === 'r') {
    for (const c of [root, ...blocks]) {
      if (down) c.y = -c.y - c.h;
      else c.x = -c.x - c.w;
    }
  }
  for (const c of rest) if (!blocks.includes(c)) [c.x, c.y] = [root.x, root.y];
}

// --- connectors ---

const isRound = (box: Box): boolean => (shapeType(box) ?? shapeType(box.children[0])) === 'ellipse';
const shapeType = (box: Box | undefined): string | undefined => box?.shape && attr(box.shape, 'type');

type Place = [x: number, y: number];
const centerOf = (box: Box): Place => [box.x + box.w / 2, box.y + box.h / 2];

/** Where the way from the middle of `box` to `to` leaves it. */
function edge(box: Box, to: Place): Place {
  const [cx, cy] = centerOf(box);
  const [dx, dy] = [to[0] - cx, to[1] - cy];
  if (!dx && !dy) return [cx, cy];
  const t = isRound(box)
    ? 1 / Math.hypot((2 * dx) / (box.w || 1), (2 * dy) / (box.h || 1))
    : Math.min(box.w / 2 / Math.abs(dx || 1e-9), box.h / 2 / Math.abs(dy || 1e-9));
  return [cx + dx * t, cy + dy * t];
}

/** The place on a side or corner `begPts` or `endPts` name. */
function namedPlace(box: Box, names: string | undefined, to: Place): Place {
  const places = (names ?? 'auto').split(/\s+/).flatMap((name): Place[] => {
    const at = { bCtr: [0.5, 1], tCtr: [0.5, 0], midL: [0, 0.5], midR: [1, 0.5], bL: [0, 1], bR: [1, 1], tL: [0, 0], tR: [1, 0], ctr: [0.5, 0.5] }[name];
    return at ? [[box.x + box.w * at[0], box.y + box.h * at[1]]] : [];
  });
  if (places.length === 0) return edge(box, to);
  return places.reduce((a, b) => (Math.hypot(a[0] - to[0], a[1] - to[1]) <= Math.hypot(b[0] - to[0], b[1] - to[1]) ? a : b));
}

/** The box a connector starts or ends at: the one it names, or else its neighbor. */
function endOf(link: Box, which: 'srcNode' | 'dstNode'): Box | undefined {
  const name = link.params.get(which);
  const row = link.parent?.children ?? [];
  const at = row.indexOf(link);
  if (name) {
    const search = (box: Box): Box | undefined => {
      if (box.name === name) return box;
      for (const c of box.children) {
        const found = search(c);
        if (found) return found;
      }
      return undefined;
    };
    if (which === 'dstNode') {
      for (const c of row.slice(at + 1)) {
        const found = search(c);
        if (found) return found;
      }
    }
    // The parent is up the tree, in the box beside the one we are in.
    for (let b = link.parent; b; b = b.parent) {
      if (b.name === name) return b;
      const beside = b.children.find((c) => c.name === name && c !== link);
      if (beside) return beside;
    }
    return undefined;
  }
  const nodes = row.filter((c) => !isLink(c) && !isGap(c));
  if (nodes.length === 0) return undefined;
  const before = row.slice(0, at).filter((c) => nodes.includes(c)).at(-1);
  const after = row.slice(at + 1).find((c) => nodes.includes(c));
  if (which === 'srcNode') {
    // To the middle of a cycle everything leads.
    if (link.parent?.alg === 'cycle' && link.parent.params.get('ctrShpMap') === 'fNode') return nodes[0];
    return before;
  }
  return after ?? (link.parent?.alg === 'cycle' ? nodes[0] : undefined);
}

/** The circle two boxes of a cycle stand on, if they do. */
function ringOf(from: Box, to: Box): { center: Place; radius: number; start: number; span: number } | undefined {
  if (!from.turn || !to.turn || from.parent !== to.parent) return undefined;
  const [[a, step], [b]] = [from.turn, to.turn];
  const [p, q] = [centerOf(from), centerOf(to)];
  const chord = Math.hypot(Math.sin(a) - Math.sin(b), Math.cos(a) - Math.cos(b));
  if (chord < 1e-6) return undefined;
  const radius = Math.hypot(p[0] - q[0], p[1] - q[1]) / chord;
  const whole = 2 * Math.PI;
  // On in the direction of the cycle.
  const ahead = (((b - a) * Math.sign(step)) % whole + whole) % whole;
  return { center: [p[0] - radius * Math.sin(a), p[1] + radius * Math.cos(a)], radius, start: a, span: ahead * Math.sign(step) };
}

const covers = (box: Box, [x, y]: Place): boolean => {
  const [dx, dy] = [(2 * (x - box.x)) / (box.w || 1) - 1, (2 * (y - box.y)) / (box.h || 1) - 1];
  return isRound(box) ? dx * dx + dy * dy < 1 : Math.abs(dx) < 1 && Math.abs(dy) < 1;
};

/** Steps along a circle in which its way out of a box is looked for. */
const ARC_STEPS = 256;

/** Around the circle its ends stand on, from the edge of one to that of the other. */
function curveAround(link: Box, from: Box, to: Box, constraints: Constraints): boolean {
  const ring = ringOf(from, to);
  if (!ring || !(ring.radius > 0)) return false;
  const { center, radius, start, span } = ring;
  const at = (angle: number, r = radius): Place => [center[0] + r * Math.sin(angle), center[1] - r * Math.cos(angle)];
  let [first, last] = [0, ARC_STEPS];
  while (first < last && covers(from, at(start + (span * first) / ARC_STEPS))) first++;
  while (last > first && covers(to, at(start + (span * last) / ARC_STEPS))) last--;
  const length = (Math.abs(span) * radius * (last - first)) / ARC_STEPS;
  if (length < 1e-6) return false;
  const [begin, finish] = pads(link, length, constraints);
  const sign = Math.sign(span);
  const a = start + (span * first) / ARC_STEPS + (sign * begin) / radius;
  const b = start + (span * last) / ARC_STEPS - (sign * finish) / radius;
  /** Curves of at most a quarter circle each. */
  const arc = (p: number, q: number, r: number): Place[][] => {
    const n = Math.max(1, Math.ceil(Math.abs(q - p) / (Math.PI / 2) - 1e-9));
    const step = (q - p) / n;
    const k = (4 / 3) * Math.tan(step / 4) * r;
    return Array.from({ length: n }, (_, i) => {
      const [u, v] = [p + i * step, p + (i + 1) * step];
      const [s, e] = [at(u, r), at(v, r)];
      return [[s[0] + k * Math.cos(u), s[1] + k * Math.sin(u)], [e[0] - k * Math.cos(v), e[1] - k * Math.sin(v)], e] as Place[];
    });
  };
  if (link.params.get('dim') === '1D') {
    setPath(link, { start: at(a), parts: arc(a, b, radius), closed: false });
    return true;
  }
  // As the preset arrow: a head as long as half the height, and a shaft of half of it.
  const h = Math.min(link.values.get('h') ?? link.h, 2 * radius);
  const head = (sign * Math.min(h / 2, (Math.abs(b - a) * radius) / 2)) / radius;
  const both = link.params.get('begSty') === 'arr';
  const [p, q] = [both ? a + head : a, b - head];
  const [outer, inner] = [radius + h / 4, Math.max(0, radius - h / 4)];
  setPath(link, {
    start: at(p, outer),
    parts: [
      ...arc(p, q, outer), [at(q, radius + h / 2)], [at(b)], [at(q, Math.max(0, radius - h / 2))], [at(q, inner)], ...arc(q, p, inner),
      ...(both ? [[at(p, Math.max(0, radius - h / 2))], [at(a)], [at(p, radius + h / 2)]] : []),
    ],
    closed: true,
  });
  return true;
}

function setPath(link: Box, path: Path): void {
  link.path = path;
  const [xs, ys] = [0, 1].map((i) => [path.start, ...path.parts.flat()].map((p) => p[i]));
  [link.x, link.y] = [Math.min(...xs), Math.min(...ys)];
  [link.w, link.h] = [Math.max(...xs) - link.x, Math.max(...ys) - link.y];
}

function pads(link: Box, distance: number, constraints: Constraints): number[] {
  link.values.set('connDist', distance);
  constraints.own(link, (type) => type === 'begPad' || type === 'endPad');
  return ['begPad', 'endPad'].map((type) => Math.max(0, Math.min(distance / 2, link.values.get(type) ?? 0)));
}

/** `false` when the connector is drawn as something simpler than it is. */
function connect(link: Box, constraints: Constraints): boolean {
  const [from, to] = [endOf(link, 'srcNode'), endOf(link, 'dstNode')];
  if (!from || !to || from === to) {
    link.hidden = true;
    return true;
  }
  const { params } = link;
  const route = params.get('connRout') ?? 'stra';
  const curved = route === 'curve' || route === 'longCurve';
  if (curved && curveAround(link, from, to, constraints)) return route === 'curve';
  const start = namedPlace(from, params.get('begPts'), centerOf(to));
  const end = namedPlace(to, params.get('endPts'), centerOf(from));
  const distance = Math.hypot(end[0] - start[0], end[1] - start[1]);
  if (distance < 1e-6) {
    link.hidden = true;
    return true;
  }
  const [begin, finish] = pads(link, distance, constraints);
  const along = (d: number): Place => [
    start[0] + ((end[0] - start[0]) * d) / distance,
    start[1] + ((end[1] - start[1]) * d) / distance,
  ];

  if (params.get('dim') !== '1D') {
    // A shape, turned to point from one to the other.
    const [cx, cy] = along((begin + distance - finish) / 2);
    link.w = distance - begin - finish;
    link.h = link.values.get('h') ?? link.h;
    [link.x, link.y] = [cx - link.w / 2, cy - link.h / 2];
    link.rotation = (Math.atan2(end[1] - start[1], end[0] - start[0]) * 180) / Math.PI;
    return !curved;
  }
  const [a, b] = [along(begin), along(distance - finish)];
  let parts: Place[][] = [[b]];
  if ((route === 'bend' || curved) && Math.abs(a[0] - b[0]) > 1e-6 && Math.abs(a[1] - b[1]) > 1e-6) {
    const sideways = (names: string | undefined): boolean => /mid[LR]/.test(names ?? '');
    const [s, e] = [sideways(params.get('begPts')), sideways(params.get('endPts'))];
    const at = { beg: 0.25, end: 0.75 }[params.get('bendPt') ?? ''] ?? 0.5;
    const [mx, my] = [a[0] + (b[0] - a[0]) * at, a[1] + (b[1] - a[1]) * at];
    const corners: Place[] = s !== e ? [s ? [b[0], a[1]] : [a[0], b[1]]] : s ? [[mx, a[1]], [mx, b[1]]] : [[a[0], my], [b[0], my]];
    // The corners of a bent line pull a curved one.
    parts = curved ? [[corners[0], corners[corners.length - 1], b]] : [...corners.map((p) => [p]), [b]];
  }
  setPath(link, { start: a, parts, closed: false });
  return route !== 'longCurve';
}

/** Lay `data` out in a frame of `w` by `h` mm; every box in the order it is drawn. */
export function layOut(definition: Element, data: Data, w: number, h: number): { boxes: Box[]; approximate: boolean } {
  const root = child(definition, 'layoutNode');
  if (!root) throw new Error('SmartArt without a layout');
  const builder = new Builder(data, root);
  const first = builder.build();
  const { boxes } = builder;
  const constraints = new Constraints();
  let simplified = false;
  const lay = (): void => {
    for (const box of boxes) {
      box.values = new Map();
      Object.assign(box, { x: 0, y: 0, w: 0, h: 0, rotation: 0, hidden: false, path: undefined, turn: undefined, overflows: false });
    }
    first.values.set('w', w);
    first.values.set('h', h);
    constraints.evaluate(boxes);
    arrange(first);
    [first.x, first.y] = [(w - first.w) / 2, (h - first.h) / 2];
    // Parents come first, so theirs is final already.
    for (const box of boxes) if (box.parent) [box.x, box.y] = [box.x + box.parent.x, box.y + box.parent.y];
    simplified = false;
    for (const box of boxes) if (isLink(box) && !connect(box, constraints)) simplified = true;
  };
  const estimated = settle(boxes, constraints, lay);
  for (const { x, y, w: bw, h: bh } of boxes) {
    if (![x, y, bw, bh].every(Number.isFinite)) throw new RangeError('SmartArt has no size');
  }
  return { boxes, approximate: simplified || estimated };
}
