import { seedFamilyKey } from './locale';
import type { TemplateSeed } from './types';

/**
 * Structural near-duplicate detection for the template catalogue
 * (docs/design/template-catalog-scaling.md §2.2, the deterministic layer).
 *
 * Each seed is reduced to a *fingerprint*: an ordered token sequence (the
 * shape a reader walks through) plus an unordered token set (traits with no
 * order). Two seeds of the same kind are compared on
 *
 * - **structure**: Jaccard over the sequence's 2-shingles together with the
 *   set's tokens, and
 * - **text**: Jaccard over the token sets of title + tags.
 *
 * A pair above both thresholds is a near-duplicate: either the second
 * template adds nothing a user could not get from the first, or the pair is
 * deliberate and says why in `near-duplicate-allow.ts`.
 *
 * Pure functions only, so the spec can unit-test them on synthetic input and
 * a script can rank the whole catalogue.
 */

/** A seed's structure, reduced to comparable tokens. */
export interface Fingerprint {
  /** Order matters: compared as adjacent pairs (2-shingles). */
  sequence: string[];
  /** Order does not matter: compared token by token. */
  set: string[];
}

export const STRUCTURE_THRESHOLD = 0.8;
export const TEXT_THRESHOLD = 0.5;

/** Lower case, placeholders (`<name>`) dropped, whitespace collapsed. */
export function normalizeLabel(text: string): string {
  return text
    .toLowerCase()
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Adjacent pairs of a sequence. A one-token sequence still yields one
 * shingle, so a single-heading document is not fingerprinted as empty.
 */
export function shingles(sequence: readonly string[], n = 2): string[] {
  if (sequence.length === 0) return [];
  if (sequence.length < n) return [sequence.join('\u241f')];
  const out: string[] = [];
  for (let i = 0; i + n <= sequence.length; i++) {
    out.push(sequence.slice(i, i + n).join('\u241f'));
  }
  return out;
}

/**
 * |A ∩ B| / |A ∪ B|. Two empty sets score 0, not 1: "nothing to compare" is
 * not evidence of a duplicate.
 */
export function jaccard(a: Iterable<string>, b: Iterable<string>): number {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size === 0 && sb.size === 0) return 0;
  let inter = 0;
  for (const x of sa) if (sb.has(x)) inter++;
  return inter / (sa.size + sb.size - inter);
}

/** The features a fingerprint is compared on. */
function features(fp: Fingerprint): string[] {
  return [
    ...shingles(fp.sequence).map((s) => `seq:${s}`),
    ...fp.set.map((s) => `set:${s}`),
  ];
}

export function structureSimilarity(a: Fingerprint, b: Fingerprint): number {
  return jaccard(features(a), features(b));
}

/** Words of a title and its tags; any script, punctuation dropped. */
export function textTokens(title: string, tags: readonly string[]): string[] {
  return [title, ...tags]
    .join(' ')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 0);
}

export function textSimilarity(
  a: Pick<TemplateSeed, 'title' | 'tags'>,
  b: Pick<TemplateSeed, 'title' | 'tags'>,
): number {
  return jaccard(textTokens(a.title, a.tags), textTokens(b.title, b.tags));
}

// ---------------------------------------------------------------------------
// Fingerprints per kind
// ---------------------------------------------------------------------------

type Content<K extends TemplateSeed['content']['kind']> = Extract<
  TemplateSeed['content'],
  { kind: K }
>;
type SlidesSlide = Content<'slides'>['document']['slides'][number];
type BoardElement = Content<'board'>['root']['elements'][number];

/**
 * The composition preset (`Decor` in `builders.ts`) a slide was painted
 * with. `decorate()` stores no name, only shapes with ids `d<n>-<part>`, so
 * the preset is read back from those parts. A slide that is not a
 * `themedDeck` slide reports `none`.
 */
export function slideDecor(slide: SlidesSlide): string {
  const parts = new Map<string, { w: number }>();
  for (const el of slide.elements) {
    const m = /^d\d+-([a-z0-9]+)$/.exec(el.id);
    if (m) parts.set(m[1], { w: el.frame.w });
  }
  if (parts.has('spine')) return 'plain';
  if (parts.has('o')) return 'block';
  if (parts.has('hd')) return 'header';
  if (parts.has('band')) return 'band';
  if (parts.has('c1')) return 'geo';
  if (parts.has('a')) return 'dots';
  if (parts.has('di')) return 'diagonal';
  const side = parts.get('side');
  if (side) return side.w >= 960 ? 'split' : 'sidebar';
  const fill = (slide.background as { fill?: { type?: string } } | undefined)
    ?.fill;
  if (fill && fill.type !== undefined && fill.type !== 'solid') {
    return 'gradient';
  }
  return 'none';
}

/** `{ r, c }` (1-based) of an A1 key, or undefined for anything else. */
function parseA1(key: string): { r: number; c: number } | undefined {
  const m = /^([A-Z]+)(\d+)$/.exec(key);
  if (!m) return undefined;
  let c = 0;
  for (const ch of m[1]) c = c * 26 + (ch.charCodeAt(0) - 64);
  return { r: Number(m[2]), c };
}

/**
 * The header tuple: the first row with at least three non-empty cells,
 * left to right. A title block above the table (an invoice's `INVOICE`
 * banner) has fewer, so it is skipped rather than mistaken for the header.
 */
function sheetHeader(cells: Content<'sheet'>['cells']): string[] {
  const rows = new Map<number, Array<{ c: number; v: string }>>();
  for (const [key, cell] of Object.entries(cells)) {
    const at = parseA1(key);
    const v = normalizeLabel(String(cell.v ?? ''));
    if (!at || v === '' || cell.f) continue;
    const row = rows.get(at.r) ?? [];
    row.push({ c: at.c, v });
    rows.set(at.r, row);
  }
  for (const r of [...rows.keys()].sort((a, b) => a - b)) {
    const row = rows.get(r)!;
    if (row.length >= 3) return row.sort((a, b) => a.c - b.c).map((x) => x.v);
  }
  return [];
}

function sheetFunctions(cells: Content<'sheet'>['cells']): string[] {
  const out = new Set<string>();
  for (const cell of Object.values(cells)) {
    if (!cell.f) continue;
    for (const m of cell.f.matchAll(/([A-Z][A-Z0-9.]*)\(/g)) out.add(m[1]);
  }
  return [...out].sort();
}

/** Plain text of a docs-model text element / block list. */
function blocksText(
  blocks: ReadonlyArray<{ inlines?: ReadonlyArray<{ text?: string }> }>,
): string {
  return blocks
    .map((b) => (b.inlines ?? []).map((i) => i.text ?? '').join(''))
    .join(' ');
}

/**
 * The labels of a form made of tables, which has no headings: the text of
 * every short cell. Sentences are left out, since the notices of official
 * forms repeat from one to the next.
 */
function cellLabels(blocks: Content<'doc'>['document']['blocks']): string[] {
  return blocks.flatMap((block) =>
    (block.tableData?.rows ?? []).flatMap((row) =>
      row.cells.flatMap((cell) => {
        const text = normalizeLabel(blocksText(cell.blocks));
        const own = text !== '' && text.length <= 20 ? [`cell:${text}`] : [];
        return [...own, ...cellLabels(cell.blocks)];
      }),
    ),
  );
}

/** A board section's title, or undefined for any other element. */
function sectionTitle(el: BoardElement): string | undefined {
  if (el.type !== 'shape') return undefined;
  const section = (el.data as { section?: { title?: string } } | undefined)
    ?.section;
  return section ? (section.title ?? '') : undefined;
}

/**
 * Board: section titles in reading order (top to bottom, then left to
 * right), plus the grid the sections sit on as `<cols>x<rows>` — the count of
 * distinct left edges by distinct top edges, so a 2×2 matrix and a
 * four-column strip differ even before their titles do.
 */
function boardFingerprint(root: Content<'board'>['root']): Fingerprint {
  const sections = root.elements
    .flatMap((el) => {
      const title = sectionTitle(el);
      return title === undefined
        ? []
        : [{ x: el.frame.x, y: el.frame.y, title: normalizeLabel(title) }];
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const cols = new Set(sections.map((s) => s.x)).size;
  const rows = new Set(sections.map((s) => s.y)).size;
  return {
    sequence: sections.map((s) => `section:${s.title}`),
    set: [`grid:${cols}x${rows}`],
  };
}

/**
 * Form: its items in order, a section as `section:<title>` and a question as
 * `q:<type>`. Question *titles* are left out on purpose — they are the
 * wording an author rewrites per template, while the type run (short,
 * short, choice, date, …) and the section titles are the form's skeleton:
 * two forms that ask the same kinds of question in the same sections are the
 * same form however each question is phrased.
 */
function formFingerprint(def: Content<'form'>['definition']): Fingerprint {
  return {
    sequence: def.items.map((item) =>
      item.kind === 'section'
        ? `section:${normalizeLabel(item.title ?? '')}`
        : `q:${item.type}`,
    ),
    set: [],
  };
}

export function fingerprint(seed: TemplateSeed): Fingerprint {
  const content = seed.content;
  switch (content.kind) {
    case 'slides': {
      const doc = content.document;
      return {
        sequence: doc.slides.map((s) => `${s.layoutId}/${slideDecor(s)}`),
        set: [`theme:${doc.meta.themeId ?? ''}`],
      };
    }
    case 'sheet':
      return {
        sequence: sheetHeader(content.cells).map((h) => `col:${h}`),
        set: sheetFunctions(content.cells).map((f) => `fn:${f}`),
      };
    case 'board':
      return boardFingerprint(content.root);
    case 'doc': {
      // The title block's text is the template's title, which the text
      // score already covers; only its position counts here.
      const headings = content.document.blocks
        .filter((b) => b.type === 'title' || b.type === 'heading')
        .map((b) =>
          b.type === 'title'
            ? 'title'
            : `h${(b as { headingLevel?: number }).headingLevel ?? 1}:${normalizeLabel(blocksText([b]))}`,
        );
      return {
        sequence:
          headings.length > 0 ? headings : cellLabels(content.document.blocks),
        set: [],
      };
    }
    case 'note':
      return {
        sequence: content.document.content
          .split('\n')
          .map((line) => /^(#{1,6})\s+(.*)$/.exec(line))
          .filter((m): m is RegExpExecArray => m !== null)
          .map((m) => `h${m[1].length}:${normalizeLabel(m[2])}`),
        set: [],
      };
    case 'form':
      return formFingerprint(content.definition);
    default: {
      const unknown: never = content;
      throw new Error(`Unknown seed kind: ${JSON.stringify(unknown)}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Catalogue scan
// ---------------------------------------------------------------------------

export interface SimilarPair {
  /** The two slugs, sorted. */
  a: string;
  b: string;
  kind: TemplateSeed['content']['kind'];
  structure: number;
  text: number;
}

/** Order-independent key for a pair of slugs. */
export const pairKey = (a: string, b: string): string =>
  a < b ? `${a} ~ ${b}` : `${b} ~ ${a}`;

/** Every same-kind, cross-family pair, scored, highest structure first. */
export function scorePairs(catalog: readonly TemplateSeed[]): SimilarPair[] {
  const prints = catalog.map((s) => ({ seed: s, fp: fingerprint(s) }));
  const out: SimilarPair[] = [];
  for (let i = 0; i < prints.length; i++) {
    for (let j = i + 1; j < prints.length; j++) {
      const x = prints[i];
      const y = prints[j];
      if (x.seed.content.kind !== y.seed.content.kind) continue;
      // A Korean variant and its English template share a structure on
      // purpose, so seeds of one family are never compared.
      if (seedFamilyKey(x.seed) === seedFamilyKey(y.seed)) continue;
      const [a, b] = [x.seed.slug, y.seed.slug].sort();
      out.push({
        a,
        b,
        kind: x.seed.content.kind,
        structure: structureSimilarity(x.fp, y.fp),
        text: textSimilarity(x.seed, y.seed),
      });
    }
  }
  return out.sort((p, q) => q.structure - p.structure || q.text - p.text);
}

/** The pairs above both thresholds. */
export function nearDuplicates(
  catalog: readonly TemplateSeed[],
): SimilarPair[] {
  return scorePairs(catalog).filter(
    (p) => p.structure > STRUCTURE_THRESHOLD && p.text > TEXT_THRESHOLD,
  );
}
