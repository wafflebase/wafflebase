import { attr, attrInt, child, children } from '../xml';

/**
 * The content of a SmartArt graphic (`<dgm:dataModel>`, ECMA-376 21.4.3) as the
 * tree a layout definition walks, and the axes it walks it by (21.4.7.7).
 */

export const MAX_POINTS = 5000;
/** Points all walks of one graphic may look at. */
const MAX_VISITS = 2_000_000;

export type PointType = 'doc' | 'node' | 'asst' | 'parTrans' | 'sibTrans';

export interface Point {
  id: string;
  type: PointType;
  parent?: Point;
  /** Each child with the transitions to it and to its next sibling around it. */
  children: Point[];
  /** Steps from the document. */
  depth: number;
  /** Place in {@link Data.order}. */
  index: number;
  /** `<dgm:t>` */
  text?: Element;
  /** `<dgm:spPr>`, which people change of a shape. */
  spPr?: Element;
}

export interface PresPoint {
  prSet: Element;
  spPr?: Element;
}

export interface Data {
  doc: Point;
  /** Every point but `doc`, as an outline lists them. */
  order: Point[];
  visits: number;
  /** What was saved of the laid out shapes, by the point and the name of each. */
  pres: Map<string, PresPoint[]>;
}

export const presKey = (id: string, name: string): string => `${id}\n${name}`;

export function readData(model: Element): Data {
  const elements = new Map<string, Element>();
  const pres: Data['pres'] = new Map();
  let doc: Element | undefined;
  for (const pt of children(child(model, 'ptLst') ?? model, 'pt')) {
    if (elements.size >= MAX_POINTS) throw new RangeError('too many points in a SmartArt graphic');
    const type = attr(pt, 'type') ?? 'node';
    if (type === 'pres') {
      const prSet = child(pt, 'prSet');
      if (!prSet) continue;
      const key = presKey(attr(prSet, 'presAssocID') ?? '', attr(prSet, 'presName') ?? '');
      const known = pres.get(key) ?? [];
      known.push({ prSet, spPr: child(pt, 'spPr') });
      pres.set(key, known);
      continue;
    }
    if (type === 'doc') doc ??= pt;
    elements.set(attr(pt, 'modelId') ?? '', pt);
  }
  if (!doc) throw new Error('SmartArt without a document');

  const links = new Map<string, Array<{ to: string; order: number; par?: string; sib?: string }>>();
  for (const cxn of children(child(model, 'cxnLst') ?? model, 'cxn')) {
    if ((attr(cxn, 'type') ?? 'parOf') !== 'parOf') continue;
    const from = attr(cxn, 'srcId') ?? '';
    const known = links.get(from) ?? [];
    known.push({
      to: attr(cxn, 'destId') ?? '', order: attrInt(cxn, 'srcOrd') ?? 0,
      par: attr(cxn, 'parTransId'), sib: attr(cxn, 'sibTransId'),
    });
    links.set(from, known);
  }

  const order: Point[] = [];
  const used = new Set<string>();
  const make = (id: string, type: PointType, parent?: Point): Point => {
    const el = elements.get(id);
    return {
      id, type, parent, children: [], depth: parent ? parent.depth + 1 : 0, index: -1,
      text: el && child(el, 't'), spPr: el && child(el, 'spPr'),
    };
  };
  const root = make(attr(doc, 'modelId') ?? '', 'doc');
  used.add(root.id);
  // Not recursive: a file may nest as deep as it has points.
  const open: Point[] = [root];
  for (let point = open.pop(); point; point = open.pop()) {
    if (point.type !== 'doc') {
      point.index = order.length;
      order.push(point);
    }
    const next = (links.get(point.id) ?? []).sort((a, b) => a.order - b.order);
    for (const { to, par, sib } of next) {
      const el = elements.get(to);
      // Each point once, so a circle of links ends.
      if (!el || used.has(to)) continue;
      used.add(to);
      const type = attr(el, 'type') === 'asst' ? 'asst' : 'node';
      point.children.push(
        make(par ?? `${to}/par`, 'parTrans', point), make(to, type, point), make(sib ?? `${to}/sib`, 'sibTrans', point),
      );
    }
    open.push(...[...point.children].reverse());
  }
  return { doc: root, order, visits: 0, pres };
}

const matches = (type: PointType, wanted: string): boolean => {
  switch (wanted) {
    case 'all': return true;
    case 'node': return type === 'node' || type === 'asst';
    case 'norm': case 'nonAsst': return type === 'node';
    case 'nonNorm': return type !== 'node';
    default: return type === wanted;
  }
};

function step(data: Data, point: Point, axis: string): Point[] {
  const siblings = point.parent?.children ?? [];
  const at = siblings.indexOf(point);
  const upwards = (from: Point | undefined): Point[] => {
    const out: Point[] = [];
    for (let p = from; p; p = p.parent) out.push(p);
    return out;
  };
  const below = (): Point[] => {
    if (point.type === 'doc') return data.order;
    let end = point.index + 1;
    while (end < data.order.length && data.order[end].depth > point.depth) end++;
    return data.order.slice(point.index + 1, end);
  };
  switch (axis) {
    case 'self': return [point];
    case 'ch': return point.children;
    case 'des': return below();
    case 'desOrSelf': return [point, ...below()];
    case 'par': return point.parent ? [point.parent] : [];
    case 'ancst': return upwards(point.parent);
    case 'ancstOrSelf': return upwards(point);
    case 'followSib': return siblings.slice(at + 1);
    case 'precedSib': return siblings.slice(0, Math.max(0, at)).reverse();
    case 'follow': return data.order.slice(point.index + 1);
    case 'preced': return data.order.slice(0, Math.max(0, point.index)).reverse();
    case 'root': return [data.doc];
    default: return []; // none
  }
}

const words = (el: Element, name: string): string[] => (attr(el, name) ?? '').split(/\s+/).filter(Boolean);

/** The points an iterator (`AG_IteratorAttributes`, 21.4.2) selects, starting from `from`. */
export function select(data: Data, from: Point, el: Element): Point[] {
  const axes = words(el, 'axis');
  const [types, starts, counts, steps, hides] = ['ptType', 'st', 'cnt', 'step', 'hideLastTrans'].map((name) => words(el, name));
  let points = [from];
  axes.forEach((axis, i) => {
    const type = types[i] ?? 'all';
    const [start, count, stride] = [Number(starts[i] ?? 1), Number(counts[i] ?? 0), Number(steps[i] ?? 1) || 1];
    const hideLast = !['0', 'false'].includes(hides[i] ?? 'true');
    points = points.flatMap((point) => {
      let found = step(data, point, axis);
      data.visits += found.length + 1;
      if (data.visits > MAX_VISITS) throw new RangeError('SmartArt walks too far');
      // Nothing follows the last sibling, so nothing leads on from it.
      if (hideLast) found = found.filter((p) => p.type !== 'sibTrans' || p.parent!.children.at(-1) !== p);
      found = found.filter((p) => matches(p.type, type));
      if (start < 0) found = found.slice(start);
      else if (start > 1) found = found.slice(start - 1);
      if (stride > 1) found = found.filter((_, k) => k % stride === 0);
      return count > 0 ? found.slice(0, count) : found;
    });
  });
  return axes.length > 0 ? points : [];
}

/** How many levels of nodes are below `point`. */
export function maxDepth(data: Data, points: readonly Point[]): number {
  let most = 0;
  for (const point of points) {
    data.visits += 1;
    if (matches(point.type, 'node')) most = Math.max(most, point.depth);
  }
  return most;
}
