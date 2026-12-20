import {
  BUILT_IN_LAYOUTS,
  DEFAULT_MASTER,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  applyLayoutToSlide,
  defaultLight,
  getBuiltInTheme,
  type ColorRole,
  type Fill,
  type ShapeKind,
  type Theme,
} from '@wafflebase/slides';
import { DEFAULT_BLOCK_STYLE } from '@wafflebase/docs';
import type { Block, BlockType } from '@wafflebase/docs';
import {
  normalizeConditionalFormatRule,
  parseRange,
  parseRef,
  resolveConditionalFormatStyleAt,
  type Cell,
  type CellStyle,
  type ConditionalFormatOperator,
  type ConditionalFormatRule,
  type ConditionalFormatStyle,
  type Worksheet,
} from '@wafflebase/sheets';
import { stableStringify } from './seed-hash';
import type { SeedContent } from './types';
import type {
  SlidesDocument,
  SlidesShapeElement,
  SlidesSlide,
  SlidesTextElement,
} from '../../yorkie/yorkie.types';

/**
 * Authoring helpers for the template catalogue.
 *
 * These exist so a template reads as its content rather than as a wall of
 * ids and frames. Everything they emit is an ordinary snapshot the product's
 * own writers accept — no seed-only shortcuts.
 */

/**
 * Readable ids, counted per module load.
 *
 * Deliberately *not* claimed to be stable across runs, which an earlier
 * version of this comment did claim: `applyLayoutToSlide` stamps every
 * placeholder it creates with `generateId()` (a random UUID prefix), and these
 * counters depend on `catalog/index.ts`'s import order, so adding a template
 * shifts the ids of everything imported after it. Neither matters — content is
 * written once, on create — but the ids are not a fixture anyone may key on.
 */
function id(prefix: string, n: number): string {
  return `${prefix}-${n}`;
}

// --------------------------------------------------------------------------
// Docs
// --------------------------------------------------------------------------

let blockCounter = 0;

/** One docs block. `bold` marks the whole line, which is all these need. */
export function block(
  type: BlockType,
  text: string,
  options?: { bold?: boolean; fontSize?: number },
): Block {
  blockCounter += 1;
  return {
    id: id('b', blockCounter),
    type,
    style: { ...DEFAULT_BLOCK_STYLE },
    inlines: [
      {
        text,
        style: {
          ...(options?.bold ? { bold: true } : {}),
          ...(options?.fontSize ? { fontSize: options.fontSize } : {}),
        },
      },
    ],
  };
}

export const title = (text: string): Block => block('title', text);

export const heading = (text: string, headingLevel: 1 | 2 | 3 = 1): Block => ({
  ...block('heading', text),
  headingLevel,
});

export const para = (text: string): Block => block('paragraph', text);

export const bullet = (text: string): Block => ({
  ...block('list-item', text),
  listKind: 'unordered',
  listLevel: 0,
});

// --------------------------------------------------------------------------
// Slides
// --------------------------------------------------------------------------

let slideCounter = 0;

/**
 * A slide on one of the built-in layouts, with its placeholders filled in
 * order.
 *
 * `applyLayoutToSlide` is what creates the placeholder elements — the same
 * call the editor makes when you pick a layout — so frames, fonts and colour
 * roles come from the layout and theme rather than being hard-coded here.
 * `texts` then fills each placeholder in slot order; a slot with no entry
 * keeps the empty block the layout seeded, which is exactly what an unfilled
 * placeholder is.
 */
export function slide(layoutId: string, texts: string[][]): SlidesSlide {
  slideCounter += 1;
  // Looked up here rather than through `getLayout`, which falls back to the
  // blank layout for an unknown id — a typo in the catalogue would then
  // silently produce an empty slide instead of failing the seed.
  const layout = BUILT_IN_LAYOUTS.find((l) => l.id === layoutId);
  if (!layout) throw new Error(`Unknown layout: ${layoutId}`);

  const s: SlidesSlide = {
    id: id('s', slideCounter),
    layoutId,
    background: {},
    elements: [],
    notes: [],
  };
  applyLayoutToSlide(s, layout, {
    master: DEFAULT_MASTER,
    theme: defaultLight,
  });

  const placeholders = s.elements.filter(
    (e): e is SlidesTextElement => e.type === 'text' && !!e.placeholderRef,
  );
  texts.forEach((lines, i) => {
    const target = placeholders[i];
    if (!target) return;
    // Keep the seeded block as the style carrier and re-key it per line, so
    // the placeholder's theme-resolved font and colour survive.
    const seed = target.data.blocks[0];
    target.data.blocks = lines.map((text, li) => ({
      ...seed,
      id: `${target.id}-p${li}`,
      inlines: [{ ...seed.inlines[0], text }],
    }));
  });
  setDisplayType(s);
  return s;
}

/** A deck on the default light theme with the built-in layouts. */
export function deck(title: string, slides: SlidesSlide[]): SlidesDocument {
  return {
    meta: { title, themeId: defaultLight.id, masterId: DEFAULT_MASTER.id },
    themes: [defaultLight],
    masters: [DEFAULT_MASTER],
    layouts: BUILT_IN_LAYOUTS,
    slides,
  } as SlidesDocument;
}

/**
 * Composition presets applied over a slide's placeholder text. A template
 * mixes these so its slides read as a designed deck (colour blocks, sidebars,
 * geometric accents) rather than text on a blank background.
 */
export type Decor =
  | 'plain'
  | 'block'
  | 'gradient'
  | 'header'
  | 'band'
  | 'geo'
  | 'dots'
  | 'diagonal'
  | 'sidebar'
  | 'split';

export type { Fill };

/** Slide canvas size in slide-logical px (16:9). */
export const SW = SLIDE_WIDTH;
export const SH = SLIDE_HEIGHT;

export const rf = (role: ColorRole): Fill => ({ kind: 'role', role });
export const grad = (r1: ColorRole, r2: ColorRole, angle = 0.5): Fill => ({
  kind: 'gradient',
  type: 'linear',
  angle,
  stops: [
    { pos: 0, color: { kind: 'role', role: r1 } },
    { pos: 1, color: { kind: 'role', role: r2 } },
  ],
});

export function shapeEl(
  idStr: string,
  kind: ShapeKind,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: Fill,
  rotation = 0,
): SlidesShapeElement {
  return {
    id: idStr,
    type: 'shape',
    frame: { x, y, w, h, rotation },
    data: { kind, fill },
  };
}

/**
 * Recolour inlines to a theme role. With `maxY`, only a text whose whole frame
 * sits above it is recoloured: a box that starts inside a header band and runs
 * past it would otherwise turn background-coloured where it leaves the band.
 */
function recolor(
  texts: SlidesTextElement[],
  role: ColorRole,
  maxY = Infinity,
): void {
  for (const t of texts) {
    if (t.frame.y + t.frame.h > maxY) continue;
    for (const b of t.data.blocks) {
      for (const inl of b.inlines) {
        inl.style = { ...inl.style, color: { kind: 'role', role } };
      }
    }
  }
}

/**
 * Move placeholder text off a left colour column into the open area
 * `[left, right]`. The texts are mapped as one group — shifted, and scaled
 * down only when their combined span is wider than the open area — so a
 * two-column layout keeps its columns side by side instead of every box
 * collapsing onto the same x.
 */
function reflowRight(
  texts: SlidesTextElement[],
  left: number,
  right: number,
): void {
  if (!texts.some((t) => t.frame.x < left)) return;
  const minX = Math.min(...texts.map((t) => t.frame.x));
  const maxX = Math.max(...texts.map((t) => t.frame.x + t.frame.w));
  // A zero-width group has nothing to scale; shifting it is enough.
  const span = maxX - minX;
  const scale = span > 0 ? Math.min(1, (right - left) / span) : 1;
  for (const t of texts) {
    t.frame.x = left + (t.frame.x - minX) * scale;
    t.frame.w = t.frame.w * scale;
  }
}

/**
 * Display type for the slides that carry one line of text on their own.
 *
 * The master's sizes are body-slide sizes: a 44pt title on the 1920px canvas
 * renders at about 29pt on a widescreen slide, which reads as a heading, not
 * a cover. These are stored points, like the master's (×4/3 to slide px).
 */
const COVER_TITLE_PT = 80;
const COVER_SUBTITLE_PT = 40;
const STATEMENT_PT = 60;
const BIG_NUMBER_PT = 144;
const BIG_NUMBER_LABEL_PT = 28;
/** Space between the figure's box and its caption. */
const BIG_NUMBER_GAP = 40;
const SECTION_LEAD_PT = 28;

/** Room for two title lines, the gap, then two subtitle lines. */
const COVER_TITLE_H = 244;
const COVER_GAP = 48;
const COVER_SUBTITLE_H = 140;
const COVER_TOP = Math.round(
  (SH - COVER_TITLE_H - COVER_GAP - COVER_SUBTITLE_H) / 2,
);

function setType(
  t: SlidesTextElement,
  fontSize: number,
  lineHeight: number,
  bold: boolean,
): void {
  t.data.blocks = t.data.blocks.map((b) => ({
    ...b,
    style: { ...b.style, lineHeight, marginBottom: 0 },
    inlines: b.inlines.map((inl) => ({
      ...inl,
      style: { ...inl.style, fontSize, ...(bold ? { bold: true } : {}) },
    })),
  }));
}

/**
 * Give a title slide a cover's type scale — a large bold title sitting on
 * the subtitle, the pair centred on the slide as one block — a
 * main-point / section slide a statement size, and a big-number slide a
 * centred caption under its figure. Frames only, before
 * `decorate`, so the presets still reflow and recolour the text.
 */
function setDisplayType(s: SlidesSlide): void {
  const texts = s.elements.filter(
    (e): e is SlidesTextElement => e.type === 'text' && !!e.placeholderRef,
  );
  if (s.layoutId === 'title-slide') {
    const [title, subtitle] = texts;
    setType(title, COVER_TITLE_PT, 1.1, true);
    title.frame.y = COVER_TOP;
    title.frame.h = COVER_TITLE_H;
    // Anchored to the bottom so a one-line title sits on its subtitle
    // instead of floating above a gap sized for two lines.
    title.data.verticalAnchor = 'bottom';
    if (subtitle) {
      setType(subtitle, COVER_SUBTITLE_PT, 1.3, false);
      subtitle.frame.y = COVER_TOP + COVER_TITLE_H + COVER_GAP;
      subtitle.frame.h = COVER_SUBTITLE_H;
      subtitle.data.verticalAnchor = 'top';
    }
  } else if (
    s.layoutId === 'main-point' ||
    s.layoutId === 'section-header' ||
    s.layoutId === 'section-title-description'
  ) {
    const [title, description] = texts;
    setType(title, STATEMENT_PT, 1.15, true);
    // A section's one-sentence description is lead copy, not a bullet.
    if (description) setType(description, SECTION_LEAD_PT, 1.35, false);
  } else if (s.layoutId === 'big-number') {
    // The label is a body placeholder, so it arrives left-aligned at body
    // size under a centred figure; centre it and size it as a caption to
    // the number rather than a stray line of body copy.
    // The figure is the slide: bold and larger than a cover title, sitting
    // on its caption rather than at the top of a box sized for it.
    const [figure, label] = texts;
    setType(figure, BIG_NUMBER_PT, 1.1, true);
    figure.data.verticalAnchor = 'bottom';
    if (label) {
      label.frame.y = figure.frame.y + figure.frame.h + BIG_NUMBER_GAP;
      setType(label, BIG_NUMBER_LABEL_PT, 1.3, false);
      label.data.blocks = label.data.blocks.map((b) => ({
        ...b,
        style: { ...b.style, alignment: 'center' },
      }));
    }
  }
}

/**
 * Paint a composition preset under the slide's placeholder text. Every slide is
 * decorated — `plain` still gets a light, consistent base treatment (an accent
 * spine + mark) so the whole deck reads as one designed presentation, not a
 * designed cover in front of blank content slides.
 */
function decorate(slide: SlidesSlide, style: Decor, tag: string): void {
  const texts = slide.elements.filter(
    (e): e is SlidesTextElement => e.type === 'text' && !!e.placeholderRef,
  );
  const under: SlidesShapeElement[] = [];
  switch (style) {
    case 'plain':
      under.push(
        shapeEl(`${tag}-spine`, 'rect', 0, 0, 14, SH, rf('accent1')),
        shapeEl(`${tag}-mark`, 'rect', 64, 64, 72, 12, rf('accent2')),
      );
      break;
    case 'block':
      // The colour field is the slide's own background, not a covering
      // rect, so the editor's Background control recolours it.
      slide.background = { fill: rf('accent1') };
      under.push(
        shapeEl(
          `${tag}-o`,
          'ellipse',
          SW - 520,
          SH - 420,
          1100,
          1100,
          rf('accent2'),
        ),
      );
      recolor(texts, 'background');
      break;
    case 'gradient':
      slide.background = { fill: grad('accent1', 'accent2', 0.5) };
      recolor(texts, 'background');
      break;
    case 'header': {
      // On a cover the band grows to hold the whole title block, so the
      // title and subtitle read knocked out of one colour field with a
      // strip of page below; elsewhere it is a 300px header behind the
      // slide title.
      const h =
        slide.layoutId === 'title-slide'
          ? Math.max(...texts.map((t) => t.frame.y + t.frame.h)) + 80
          : 300;
      under.push(shapeEl(`${tag}-hd`, 'rect', 0, 0, SW, h, rf('accent1')));
      recolor(texts, 'background', h);
      break;
    }
    case 'band':
      under.push(
        shapeEl(`${tag}-line`, 'rect', 0, 832, SW, 8, rf('accent3')),
        shapeEl(`${tag}-band`, 'rect', 0, 840, SW, SH - 840, rf('accent1')),
        shapeEl(`${tag}-dot`, 'ellipse', 150, 748, 200, 200, rf('accent2')),
      );
      break;
    case 'geo':
      under.push(
        shapeEl(`${tag}-c1`, 'ellipse', 1360, 640, 900, 900, rf('accent1')),
        shapeEl(`${tag}-c2`, 'ellipse', 1630, 120, 240, 240, rf('accent2')),
        shapeEl(`${tag}-d`, 'diamond', 1180, 720, 170, 170, rf('accent3')),
      );
      break;
    case 'dots':
      under.push(
        shapeEl(`${tag}-a`, 'ellipse', 1680, 110, 190, 190, rf('accent1')),
        shapeEl(`${tag}-b`, 'ellipse', 1500, 300, 96, 96, rf('accent2')),
        shapeEl(`${tag}-c`, 'ellipse', 1770, 410, 64, 64, rf('accent3')),
        shapeEl(`${tag}-e`, 'ellipse', 1590, 90, 52, 52, rf('accent2')),
      );
      break;
    case 'diagonal':
      under.push(
        shapeEl(`${tag}-di`, 'rect', -320, 820, 2700, 460, rf('accent1'), 0.11),
        shapeEl(`${tag}-do`, 'ellipse', 120, 120, 150, 150, rf('accent2')),
      );
      break;
    case 'sidebar':
    case 'split': {
      const w = style === 'split' ? 960 : 640;
      // No edge rule on the column: an 8px accent3 strip there read as a
      // rendering seam between two flat fields (and, painted over the
      // circle, cut straight through the disc). The colour edge is enough.
      under.push(
        shapeEl(`${tag}-side`, 'rect', 0, 0, w, SH, rf('accent1')),
        shapeEl(
          `${tag}-so`,
          'ellipse',
          w - 360,
          SH - 360,
          520,
          520,
          rf('accent2'),
        ),
      );
      reflowRight(texts, w + 100, SW - 128);
      break;
    }
    default: {
      const unknownDecor: never = style;
      throw new Error(`Unknown decor: ${String(unknownDecor)}`);
    }
  }
  slide.elements = [...under, ...slide.elements];
}

/**
 * A deck on a chosen theme. Slides are `[layoutId, texts]` or
 * `[layoutId, texts, decor]` tuples: the whole deck shares one theme, and each
 * slide can carry a composition preset (see {@link Decor}) so a template reads
 * as a designed deck, not text on a blank background. `themeId`/`themes` embed
 * the theme so the deck renders with that look even before the picker opens.
 */
export function themedDeck(
  theme: Theme | string,
  title: string,
  slideSpecs: Array<[string, string[][]] | [string, string[][], Decor]>,
): SlidesDocument {
  // A string is a built-in theme id. `getBuiltInTheme` falls back to
  // default-light for an unknown id, which would silently strip a template's
  // look — so verify the resolved id matches and fail the seed on a typo.
  let resolvedTheme: Theme;
  if (typeof theme === 'string') {
    resolvedTheme = getBuiltInTheme(theme);
    if (resolvedTheme.id !== theme) {
      throw new Error(`Unknown built-in theme id: ${theme}`);
    }
  } else {
    resolvedTheme = theme;
  }

  const slides = slideSpecs.map((spec) => {
    const [layoutId, texts, style] = spec;
    slideCounter += 1;
    const layout = BUILT_IN_LAYOUTS.find((l) => l.id === layoutId);
    if (!layout) throw new Error(`Unknown layout: ${layoutId}`);

    const s: SlidesSlide = {
      id: id('s', slideCounter),
      layoutId,
      background: {},
      elements: [],
      notes: [],
    };
    applyLayoutToSlide(s, layout, {
      master: DEFAULT_MASTER,
      theme: resolvedTheme,
    });

    const placeholders = s.elements.filter(
      (e): e is SlidesTextElement => e.type === 'text' && !!e.placeholderRef,
    );
    // Unlike `slide()`, an entry with no placeholder to land in is an error:
    // these decks are authored against a layout's slot count, so a surplus
    // entry is a mistake that would otherwise vanish from the template.
    if (texts.length > placeholders.length) {
      throw new Error(
        `Layout ${layoutId} has ${placeholders.length} placeholders, got ${texts.length} text entries`,
      );
    }
    texts.forEach((lines, i) => {
      const target = placeholders[i];
      const seed = target.data.blocks[0];
      target.data.blocks = lines.map((text, li) => ({
        ...seed,
        id: `${target.id}-p${li}`,
        inlines: [{ ...seed.inlines[0], text }],
      }));
    });

    setDisplayType(s);
    decorate(s, (style as Decor) ?? 'plain', `d${slideCounter}`);
    return s;
  });

  return {
    meta: {
      title,
      themeId: resolvedTheme.id,
      masterId: DEFAULT_MASTER.id,
    },
    themes: [resolvedTheme],
    masters: [DEFAULT_MASTER],
    layouts: BUILT_IN_LAYOUTS,
    slides,
  } as SlidesDocument;
}

// --------------------------------------------------------------------------
// Sheets
// --------------------------------------------------------------------------

/** Header cell: bold on a light fill, which is what every sheet here uses. */
export const th = (v: string): Cell => ({
  v,
  s: { b: true, bg: '#F1F3F4' },
});

export const cell = (v: string, s?: CellStyle): Cell => ({
  v,
  ...(s ? { s } : {}),
});

/**
 * A formula cell, carrying the value it currently evaluates to.
 *
 * The cached `v` is not optional decoration. The calculator is async and needs
 * a live `Sheet`, so nothing recomputes a formula until an editor session
 * opens the document — and a template is *previewed* far more often than it is
 * opened. Without `v`, every derived column reads blank on the one screen that
 * decides whether somebody uses the template, which looks broken rather than
 * empty. Caching the value beside the formula is what a real `.xlsx` does, and
 * the first edit recalculates it like any other cell.
 *
 * The catalogue test recomputes these, so a sample number that is edited
 * without updating its total fails CI rather than shipping a wrong sum.
 */
export const formula = (f: string, v: string, s?: CellStyle): Cell => ({
  f,
  v,
  ...(s ? { s } : {}),
});

const USD: CellStyle = { nf: 'currency', cu: 'USD' };

export const money = (v: string): Cell => ({ v, s: { ...USD } });

export const moneyFormula = (f: string, v: string): Cell => ({
  f,
  v,
  s: { ...USD },
});

export const boldMoneyFormula = (f: string, v: string): Cell => ({
  f,
  v,
  s: { ...USD, b: true },
});

/**
 * A sheet seed's `colWidths`, written by column letter: `{ A: 160, G: 220 }`
 * becomes the worksheet's own position-keyed map (`{ "1": 160, "7": 220 }`).
 * Widths are CSS pixels; the grid's default column is 100.
 */
export function colWidths(
  byLetter: Record<string, number>,
): Worksheet['colWidths'] {
  const out: Worksheet['colWidths'] = {};
  for (const [letter, width] of Object.entries(byLetter)) {
    if (!/^[A-Z]+$/.test(letter)) {
      throw new Error(`Bad column letter: ${letter}`);
    }
    if (!(width > 0)) throw new Error(`Bad width for ${letter}: ${width}`);
    out[String(colIndex(letter))] = width;
  }
  return out;
}

/**
 * One conditional-format rule in the engine's own shape, from A1 ranges.
 *
 * `ranges` are A1 (`H2:H200`, or a bare `H5` for one cell). `id` must be
 * unique within the sheet; the seeds prefix it with their template's name.
 * The engine matches against a cell's *value* (its cached `v` for a
 * formula), so a rule over a formula column colours the preview too.
 * `textContains` is a case-insensitive substring test — keep the words in a
 * ruled column distinct enough that one never contains another.
 */
export function conditionalFormat(
  id: string,
  ranges: string | string[],
  op: ConditionalFormatOperator,
  style: ConditionalFormatStyle,
  value?: string,
  value2?: string,
): ConditionalFormatRule {
  return {
    id,
    // A bare `H5` is the one-cell range `H5:H5`.
    ranges: (Array.isArray(ranges) ? ranges : [ranges]).map((r) =>
      parseRange(r.includes(':') ? r : `${r}:${r}`),
    ),
    op,
    ...(value !== undefined ? { value } : {}),
    ...(value2 !== undefined ? { value2 } : {}),
    style,
  };
}

/**
 * What is wrong with a sheet seed's widths and conditional formats, as one
 * line per problem — empty when nothing is. The family specs assert it is
 * empty for every sheet they hold.
 *
 * - A width is keyed by 1-based column position and is a whole number of
 *   pixels a person could still read (20–600).
 * - A rule is exactly what the editor's store would keep: it survives
 *   `normalizeConditionalFormatRule` unchanged, so no range is reversed or
 *   malformed and no operator is missing its value.
 * - Rule ids are unique within the sheet.
 * - No range reaches row 1 — the header (or a form's title) on every sheet
 *   here — where a status word in a column title would light up.
 * - Every rule matches at least one cell of the sample, so a rule over the
 *   wrong column, or a word misspelled against the data, fails here rather
 *   than shipping a sheet that never colours.
 */
export function sheetFormatProblems(
  content: Extract<SeedContent, { kind: 'sheet' }>,
): string[] {
  const problems: string[] = [];
  for (const [key, width] of Object.entries(content.colWidths ?? {})) {
    if (!/^[1-9]\d*$/.test(key))
      problems.push(`width key ${key} is not a position`);
    if (!Number.isInteger(width) || width < 20 || width > 600) {
      problems.push(`width ${key}=${width} is out of range`);
    }
  }
  const cells = Object.entries(content.cells).map(
    ([a1, c]) => [parseRef(a1), c] as const,
  );
  const ids = new Set<string>();
  for (const rule of content.conditionalFormats ?? []) {
    if (ids.has(rule.id)) problems.push(`rule id ${rule.id} is repeated`);
    ids.add(rule.id);
    const normalized = normalizeConditionalFormatRule(rule);
    if (!normalized || stableStringify(normalized) !== stableStringify(rule)) {
      problems.push(`rule ${rule.id} does not survive normalization`);
      continue;
    }
    if (rule.ranges.some(([from]) => from.r <= 1)) {
      problems.push(`rule ${rule.id} reaches into the header row`);
    }
    // The engine's own resolver, which checks the range and the value.
    const matched = cells.some(
      ([ref, c]) =>
        resolveConditionalFormatStyleAt([rule], ref.r, ref.c, c) !== undefined,
    );
    if (!matched) problems.push(`rule ${rule.id} matches no sample cell`);
  }
  return problems;
}

/**
 * Lay a rectangular block of cells out from `A1`-style top-left corner.
 * Returns an A1-keyed record ready for `SeedContent`.
 */
export function rows(
  startRef: string,
  table: (Cell | null)[][],
): Record<string, Cell> {
  const m = /^([A-Z]+)(\d+)$/.exec(startRef);
  if (!m) throw new Error(`Bad start ref: ${startRef}`);
  const startCol = colIndex(m[1]);
  const startRow = Number(m[2]);

  const out: Record<string, Cell> = {};
  table.forEach((row, r) => {
    row.forEach((c, i) => {
      if (c === null) return;
      out[`${colName(startCol + i)}${startRow + r}`] = c;
    });
  });
  return out;
}

function colIndex(name: string): number {
  let n = 0;
  for (const ch of name) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

function colName(index: number): string {
  let n = index;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}
