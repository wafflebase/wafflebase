import { attr } from '../xml';
import { FONT_TYPES, MARGIN_TYPES, SECOND_LEVEL, size as sizeOf, valueOf, type Box, type Constraints } from './layout';
import { fits, measure, type Measured } from './text';

/**
 * Rules (`<dgm:ruleLst>`, ECMA-376 21.4.2.24): what may give way when a text
 * does not fit its box, or boxes the one around them. They are tried in order;
 * each moves its value from what constraints made it only as far as needed,
 * or else to its end, where it stays for the next.
 */

/** Largest and smallest size SmartArt gives its text, in points. */
const LARGEST = 65;
const SMALLEST = 5;
/** Times larger a box may become when a rule sets no end. */
const NO_END = 1000;
/** Times that boxes made larger for their text may push each other. */
const MAX_ROUNDS = 4;
const MAX_LAYOUTS = 300;
/** Constraints, boxes and words looked at in all of them. */
const MAX_WORK = 20_000_000;

const number = (rule: Element, name: string): number => {
  const text = attr(rule, name);
  return text === undefined ? NaN : /^INF$/i.test(text) ? Infinity : Number(text);
};
/** How far a rule goes from `initial`, or NaN when it does not say. */
function endOf(rule: Element, initial: number): number {
  const [val, fact, max] = ['val', 'fact', 'max'].map((name) => number(rule, name));
  const end = Number.isNaN(val) ? fact * initial : val;
  return end > max ? max : end;
}
const isOwn = (rule: Element): boolean => (attr(rule, 'for') ?? 'self') === 'self';
const isFont = (rule: Element): boolean => FONT_TYPES.has(attr(rule, 'type') ?? '');

/** The value nearest to `from` that `works`, `to` being known to. */
function nearest(from: number, to: number, whole: boolean, works: (v: number) => boolean): number {
  let [bad, good] = [from, to];
  for (let i = 0; i < 24; i++) {
    let v = (bad + good) / 2;
    if (whole) v = good < bad ? Math.ceil(v) : Math.floor(v);
    if (v === bad || v === good || Math.abs(bad - good) < 1e-3 * Math.abs(good)) break;
    if (works(v)) good = v;
    else bad = v;
  }
  return good;
}

/** Lay boxes out until rules are met; `true` when that took guesses about text. */
export function settle(boxes: readonly Box[], constraints: Constraints, lay: () => void): boolean {
  const texts = new Map<Box, Measured[]>();
  let words = 0;
  for (const box of boxes) {
    const measured = measure(box);
    if (measured.length > 0) texts.set(box, measured);
    for (const p of measured) words += p.words.length;
  }
  const unfit = new Set<Box>();
  let [guessed, left, work] = [false, MAX_LAYOUTS, 0];
  const again = (): void => {
    lay();
    left--;
    work += constraints.work + boxes.length + words * 10;
  };
  const isSpent = (): boolean => left <= 0 || work > MAX_WORK;

  /** Font sizes of a box and the margins that go by them. */
  const setSize = (box: Box, size: number, ratio: number): void => {
    const second = box.ownLimits.get('secFontSz')?.to ?? Infinity;
    box.fonts = [size, Math.max(SMALLEST, Math.min(size * ratio, second))];
    box.values.set('primFontSz', size);
    box.values.set('secFontSz', box.fonts[1]);
    constraints.own(box, (type) => MARGIN_TYPES.has(type));
  };
  const ratios = new Map<Box, number>();

  /** Follow the rules a text has for its own box. */
  const fitText = (box: Box, text: readonly Measured[], mayGrow: boolean): void => {
    const known = box.values.get('primFontSz');
    const wanted = Math.min(LARGEST, Math.max(SMALLEST, known ?? LARGEST));
    const ratio = (box.values.get('secFontSz') ?? wanted * SECOND_LEVEL) / wanted;
    ratios.set(box, ratio);
    let size = wanted;
    const fit = (at = size): boolean => {
      setSize(box, at, ratio);
      return fits(box, text, ...box.fonts);
    };
    unfit.delete(box);
    if (fit()) return;
    guessed = true;
    const shrink = (end: number): boolean => {
      const least = Math.max(SMALLEST, end);
      if (!(least < size)) return false;
      size = fit(least) ? nearest(size, least, true, fit) : least;
      return fit();
    };
    const own = box.rules.filter(isOwn);
    // One of which nothing is said has any size.
    if (own.length === 0 && known === undefined && shrink(SMALLEST)) return;
    for (const rule of own) {
      const type = attr(rule, 'type') ?? '';
      if (type === 'primFontSz') {
        if (shrink(endOf(rule, wanted))) return;
      } else if (type === 'w' || type === 'h') {
        const before = box.growth.get(type) ?? 1;
        const now = box[type];
        const most = Math.min(NO_END, endOf(rule, now / before) / now);
        if (!mayGrow || !(most > 1)) continue;
        const grow = (by: number): boolean => {
          box[type] = now * by;
          return fit();
        };
        const by = grow(most) ? nearest(1, most, false, grow) : most;
        box.growth.set(type, before * by);
        if (grow(by)) return;
      } else if (type === 'secFontSz' || MARGIN_TYPES.has(type)) {
        const from = box.values.get(type) ?? 0;
        const end = endOf(rule, from);
        if (!(end < from)) continue;
        const move = (to: number): boolean => {
          box.ownLimits.set(type, { to, grows: false });
          return fit();
        };
        if (move(end) && move(nearest(from, end, type === 'secFontSz', move))) return;
      }
    }
    unfit.add(box);
  };

  /** One layout, with every text in it. */
  const layTexts = (): void => {
    for (const box of boxes) {
      box.growth.clear();
      box.ownLimits.clear();
    }
    for (let round = 0; ; round++) {
      again();
      const before = [...texts.keys()].map((box) => ['w', 'h'].map((type) => box.growth.get(type) ?? 1));
      const mayGrow = round < MAX_ROUNDS;
      for (const [box, text] of texts) if (!box.hidden) fitText(box, text, mayGrow);
      // What is the same for some grows for all of them.
      for (const { type, boxes: group } of constraints.groups) {
        if (type !== 'w' && type !== 'h') continue;
        const most = Math.max(...group.map((box) => box.growth.get(type) ?? 1));
        if (most > 1) for (const box of group) box.growth.set(type, most);
      }
      const grew = [...texts.keys()].some((box, i) => ['w', 'h'].some((type, k) => (box.growth.get(type) ?? 1) > before[i][k] * 1.005));
      if (!grew || !mayGrow || isSpent()) break;
    }
    shareFonts();
  };

  /** Boxes joined by any group of fonts have the smallest size of any of them. */
  const shareFonts = (): void => {
    const leader = new Map<Box, Box>();
    const find = (box: Box): Box => {
      let b = box;
      while (leader.has(b)) b = leader.get(b)!;
      // Shorten the way, or many groups in a row make it long.
      if (b !== box) leader.set(box, b);
      return b;
    };
    for (const { type, boxes: group } of constraints.groups) {
      if (!FONT_TYPES.has(type)) continue;
      for (const box of group) {
        const [a, b] = [find(group[0]), find(box)];
        if (a !== b) leader.set(b, a);
      }
    }
    const least = new Map<Box, number>();
    for (const box of texts.keys()) {
      if (!box.hidden) least.set(find(box), Math.min(least.get(find(box)) ?? LARGEST, box.fonts[0]));
    }
    for (const box of texts.keys()) {
      setSize(box, Math.min(box.fonts[0], least.get(find(box)) ?? LARGEST), ratios.get(box) ?? SECOND_LEVEL);
      box.fonts[1] = Math.round(box.fonts[1]);
    }
  };

  // Rules about the boxes inside, which hold for every box made from them.
  const holders = new Map<Element, Box[]>();
  for (const box of boxes) {
    const rules = box.rules.filter((rule) => !texts.has(box) || !isOwn(rule));
    if (rules.length === 0) continue;
    box.rigid = true;
    holders.set(rules[0], [...(holders.get(rules[0]) ?? []), box]);
  }
  layTexts();
  for (const [first, group] of [...holders].reverse()) {
    const { rules } = group[0];
    const targets = (rule: Element): Box[] =>
      group.flatMap((box) => constraints.targets(box, attr(rule, 'for') ?? 'self', attr(rule, 'forName') ?? '', attr(rule, 'ptType') ?? 'all'));
    const sized = new Set(rules.filter(isFont).flatMap(targets));
    const isRoomy = (): boolean => !group.some((box) => box.overflows);
    const isFine = (): boolean => isRoomy() && ![...sized].some((box) => unfit.has(box));
    for (const rule of rules.slice(rules.indexOf(first))) {
      if (isFine() || isSpent()) break;
      const type = attr(rule, 'type') ?? '';
      const moved = targets(rule).filter((box) => !(texts.has(box) && isOwn(rule)));
      if (moved.length === 0 || (!isFont(rule) && isRoomy())) continue;
      const value = (box: Box): number | undefined => (type === 'w' || type === 'h' ? sizeOf(box, type) : valueOf(box, type, true));
      const from = Math.max(...moved.map((box) => value(box) ?? -Infinity));
      const end = Math.min(endOf(rule, from), Math.abs(from) * NO_END);
      if (!Number.isFinite(from) || Number.isNaN(end) || end === from) continue;
      const works = (to: number): boolean => {
        for (const box of moved) box.limits.set(type, { to, grows: end > from });
        layTexts();
        return isFont(rule) ? isFine() : isRoomy();
      };
      if (!works(end)) continue;
      const best = nearest(from, end, isFont(rule), (v) => !isSpent() && works(v));
      if (!works(best)) guessed = true;
      // Each could stop on its own, but here all go as far as the last.
      if (group.length > 1) guessed = true;
    }
    if (isRoomy()) continue;
    for (const box of group) box.rigid = false;
    layTexts();
  }
  return guessed || isSpent();
}
