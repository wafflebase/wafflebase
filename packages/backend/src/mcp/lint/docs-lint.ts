import type { Block } from '@wafflebase/docs';

/**
 * Pure structural/stylistic lint for docs blocks. Heuristics cover English
 * and Korean (plus basic CJK) text. Never throws on malformed stored data.
 */

export type DocsLintRule =
  | 'missing-lead'
  | 'bullet-wall'
  | 'long-cell'
  | 'long-paragraph'
  | 'generic-heading'
  | 'change-note'
  | 'empty-section'
  | 'deep-heading';

export interface DocsLintFinding {
  rule: DocsLintRule;
  severity: 'warning' | 'info';
  blockId: string;
  /** 0-based top-level block index. */
  blockIndex: number;
  /** At most 80 chars of the block's text. */
  excerpt: string;
  /** One sentence: what is wrong and how to fix it. */
  message: string;
  /** 0-based cell coordinates (long-cell only). */
  cell?: { row: number; col: number };
}

export interface DocsLintOptions {
  rules?: DocsLintRule[];
  /** Max consecutive list items before bullet-wall fires (default 7). */
  maxListRun?: number;
  /** Max words per table cell (default 40). */
  maxCellWords?: number;
  /** Max sentences per paragraph (default 5). */
  maxParagraphSentences?: number;
  /** Max words per paragraph (default 120). */
  maxParagraphWords?: number;
}

export const DOCS_LINT_RULES: readonly DocsLintRule[] = Object.freeze([
  'missing-lead',
  'bullet-wall',
  'long-cell',
  'long-paragraph',
  'generic-heading',
  'change-note',
  'empty-section',
  'deep-heading',
]);

const SEVERITY: Record<DocsLintRule, DocsLintFinding['severity']> = {
  'missing-lead': 'warning',
  'bullet-wall': 'warning',
  'long-cell': 'warning',
  'long-paragraph': 'warning',
  'empty-section': 'warning',
  'change-note': 'warning',
  'generic-heading': 'info',
  'deep-heading': 'info',
};

const EXCERPT_MAX = 80;
const MAX_HEADING_LEVEL = 4;

/*
 * Work bounds. docs_lint runs on the shared backend event loop over
 * user-controlled text, so every heuristic is a linear scan and the total
 * work per call is capped.
 */
/** Top-level blocks linted per call; later blocks are skipped. */
export const MAX_LINT_BLOCKS = 5_000;
/** Total block text (chars) linted per call; later blocks are skipped. */
export const MAX_LINT_CHARS = 1_000_000;
/**
 * Text examined per block (or table cell) for word/sentence counts. Counts
 * on a longer block are lower bounds, which is enough to flag it as long.
 */
export const MAX_BLOCK_TEXT = 20_000;
/** Change notes are recognized by a short leading prefix only. */
const CHANGE_NOTE_PREFIX = 120;
/** Headings longer than this cannot be one of the generic headings. */
const GENERIC_HEADING_MAX = 40;
/** Text flattened to build an excerpt (after leading whitespace). */
const EXCERPT_SCAN = EXCERPT_MAX * 4;

const GENERIC_HEADINGS = new Set([
  'overview',
  'introduction',
  'intro',
  'summary',
  'background',
  'conclusion',
  'details',
  'misc',
  'miscellaneous',
  'general',
  'notes',
  '개요',
  '소개',
  '요약',
  '배경',
  '결론',
  '기타',
  '서론',
  '상세',
  '세부사항',
  '일반',
]);

const CHANGE_KEYWORDS =
  '갱신|업데이트|수정|변경|추가|update|updated|edit|edited|changes?';
const DATE = '\\d{4}[-./]\\d{1,2}[-./]\\d{1,2}|\\d{1,2}[/.]\\d{1,2}';

/*
 * Why these are linear: every pattern is anchored with `^` (V8 tries only
 * offset 0), every quantifier is bounded (`{0,n}`), and no two quantified
 * runs can match the same characters back to back. Each whitespace run sits
 * between literal tokens (a keyword, a date, a bracket), and the optional
 * keyword group owns its trailing whitespace, so a failed match backtracks
 * over at most a handful of bounded choices. They also only ever see the
 * first CHANGE_NOTE_PREFIX chars of a block.
 */
const CHANGE_NOTE_PATTERNS: RegExp[] = [
  /^v?\d{1,6}(?:\.\d{1,6}){1,6}\s{0,8}(?:(?:갱신|업데이트|수정|변경|update|updated|changes?)\s{0,8})?[:：]/i,
  /^(?:update|updated|edit|edited|changelog|change log|변경|변경사항|변경 사항|업데이트|갱신|수정|추가)\s{0,8}(?:\([^()]{0,60}\)\s{0,8})?[:：]/i,
  new RegExp(`^(?:${DATE})\\s{0,8}(?:${CHANGE_KEYWORDS})\\s{0,8}[:：]`, 'i'),
  new RegExp(
    `^[(（[]\\s{0,8}(?:(?:${DATE})\\s{0,8})?(?:${CHANGE_KEYWORDS})\\s{0,8}[)）\\]]`,
    'i',
  ),
];

const ABBREVIATIONS = new Set([
  'e.g',
  'i.e',
  'etc',
  'vs',
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'st',
  'jr',
  'sr',
  'no',
  'fig',
  'cf',
  'approx',
  'inc',
  'ltd',
  'co',
]);

// CJK ideographs, Hiragana, Katakana (Hangul intentionally excluded: Korean
// separates eojeol with spaces). All ranges are in the BMP, so a per-code-unit
// check is exact.
function isCjk(code: number): boolean {
  return (
    (code >= 0x3040 && code <= 0x30ff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0xf900 && code <= 0xfaff)
  );
}

// Single-character test, so linear when called once per character.
const WS = /\s/;

function blockText(block: Block | null | undefined): string {
  const inlines = (block as { inlines?: unknown } | null | undefined)?.inlines;
  if (!Array.isArray(inlines)) return '';
  return inlines
    .map((i) =>
      i && typeof (i as { text?: unknown }).text === 'string'
        ? (i as { text: string }).text
        : '',
    )
    .join('');
}

function excerptOf(text: string): string {
  // `\s+` with /g consumes each whitespace run once (no nested quantifier),
  // and it only sees a bounded slice.
  const head = text.trimStart();
  const flat = head.slice(0, EXCERPT_SCAN).replace(/\s+/g, ' ').trim();
  return flat.length <= EXCERPT_MAX && head.length <= EXCERPT_SCAN
    ? flat
    : `${flat.slice(0, EXCERPT_MAX - 1)}…`;
}

/**
 * Whitespace-separated tokens; a token with more than 20 CJK chars counts as
 * ceil(length / 2) words. One pass, no regex over the whole text.
 */
function countWords(text: string): number {
  let total = 0;
  let len = 0;
  let cjk = 0;
  const flush = () => {
    if (len) total += cjk > 20 ? Math.ceil(len / 2) : 1;
    len = 0;
    cjk = 0;
  };
  for (let i = 0; i < text.length; i++) {
    if (WS.test(text[i])) {
      flush();
      continue;
    }
    len++;
    if (isCjk(text.charCodeAt(i))) cjk++;
  }
  flush();
  return total;
}

function countSentences(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  let count = 0;
  let segmentHasContent = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (!WS.test(ch)) segmentHasContent = true;
    if ('。！？'.includes(ch)) {
      if (segmentHasContent) count++;
      segmentHasContent = false;
      continue;
    }
    if (!'.!?'.includes(ch)) continue;
    // Absorb runs like "?!" or "..." and trailing closing quotes/brackets.
    let j = i + 1;
    while (j < trimmed.length && '.!?)"\'”’»」』]'.includes(trimmed[j])) j++;
    const atBoundary = j >= trimmed.length || WS.test(trimmed[j]);
    if (!atBoundary) {
      i = j - 1;
      continue;
    }
    if (ch === '.' && j === i + 1 && isAbbreviation(trimmed, i)) continue;
    if (segmentHasContent) count++;
    segmentHasContent = false;
    i = j - 1;
  }
  if (segmentHasContent) count++;
  return count;
}

const ABBREVIATION_SCAN = 16;

function isAbbreviation(text: string, dotIndex: number): boolean {
  // Abbreviations are short: look back at most ABBREVIATION_SCAN chars.
  let start = dotIndex;
  while (start > 0 && !WS.test(text[start - 1])) {
    if (dotIndex - start >= ABBREVIATION_SCAN) return false;
    start--;
  }
  // Anchored single char class: one linear pass over <= 16 chars.
  const word = text
    .slice(start, dotIndex)
    .toLowerCase()
    .replace(/^[("'“‘]+/, '');
  return ABBREVIATIONS.has(word);
}

const HEADING_TRAILING = new Set(' :：.。!！?？-–—');

/**
 * Lowercased heading with a leading section number ("2.1", "IV.") and
 * trailing punctuation removed; null when too long to be generic. The prefix
 * regex is anchored and bounded; the trailing strip is a backward scan (an
 * unanchored `[...]+$` would be quadratic on long punctuation runs).
 */
function normalizeHeading(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length > GENERIC_HEADING_MAX) return null;
  const s = trimmed
    .toLowerCase()
    .replace(/^(?:\d{1,6}(?:\.\d{1,6}){0,6}\.?|[ivxlc]{1,8}\.)\s*/, '');
  let end = s.length;
  while (end > 0 && (HEADING_TRAILING.has(s[end - 1]) || WS.test(s[end - 1])))
    end--;
  return s.slice(0, end).trim();
}

function headingLevel(block: Block): number {
  const level = Number((block as { headingLevel?: unknown }).headingLevel);
  return Number.isFinite(level) && level >= 1 ? level : 1;
}

function isBlank(block: Block): boolean {
  // `\S` stops at the first non-whitespace char: linear.
  return block.type === 'paragraph' && !/\S/.test(blockText(block));
}

/** Blocks that neither carry content nor end a section. */
function isFiller(block: Block): boolean {
  return (
    isBlank(block) ||
    block.type === 'horizontal-rule' ||
    block.type === 'page-break'
  );
}

function tableCells(
  block: Block,
): { row: number; col: number; text: string }[] {
  const rows = (block as { tableData?: { rows?: unknown } }).tableData?.rows;
  if (!Array.isArray(rows)) return [];
  const out: { row: number; col: number; text: string }[] = [];
  rows.forEach((row, r) => {
    const cells = (row as { cells?: unknown } | null)?.cells;
    if (!Array.isArray(cells)) return;
    cells.forEach((cell, c) => {
      const blocks = (cell as { blocks?: unknown } | null)?.blocks;
      if (!Array.isArray(blocks)) return;
      const text = blocks
        .map((b) => blockText(b as Block))
        .filter((t) => t)
        .join(' ');
      out.push({ row: r, col: c, text });
    });
  });
  return out;
}

export interface DocsLintResult {
  findings: DocsLintFinding[];
  /** Set when a work cap stopped linting before the end of the document. */
  limited?: {
    reason: 'blocks' | 'chars';
    /** Top-level blocks linted before the cap (the rest were skipped). */
    lintedBlocks: number;
    totalBlocks: number;
  };
}

export function lintDocsBlocks(
  blocks: Block[],
  options: DocsLintOptions = {},
): DocsLintFinding[] {
  return lintDocs(blocks, options).findings;
}

/** Like lintDocsBlocks, but also reports when a work cap was hit. */
export function lintDocs(
  blocks: Block[],
  options: DocsLintOptions = {},
): DocsLintResult {
  const enabled = new Set<DocsLintRule>(options.rules ?? DOCS_LINT_RULES);
  const maxListRun = options.maxListRun ?? 7;
  const maxCellWords = options.maxCellWords ?? 40;
  const maxSentences = options.maxParagraphSentences ?? 5;
  const maxWords = options.maxParagraphWords ?? 120;

  const list: Block[] = (Array.isArray(blocks) ? blocks : []).filter(
    (b): b is Block =>
      !!b && typeof b === 'object' && typeof b.type === 'string',
  );
  // Preserve original indices even when malformed entries were dropped.
  const indexOf = new Map<Block, number>();
  (Array.isArray(blocks) ? blocks : []).forEach((b, i) => {
    if (b && typeof b === 'object') indexOf.set(b, i);
  });

  const findings: DocsLintFinding[] = [];
  const push = (
    rule: DocsLintRule,
    block: Block,
    text: string,
    message: string,
    cell?: { row: number; col: number },
  ) => {
    if (!enabled.has(rule)) return;
    findings.push({
      rule,
      severity: SEVERITY[rule],
      blockId: typeof block.id === 'string' ? block.id : '',
      blockIndex: indexOf.get(block) ?? -1,
      excerpt: excerptOf(text),
      message,
      ...(cell ? { cell } : {}),
    });
  };

  let limited: DocsLintResult['limited'];
  let charsSeen = 0;
  for (let i = 0; i < list.length; i++) {
    // A block is linted while budget remains before it; per-block work is
    // itself bounded by MAX_BLOCK_TEXT, so one huge block cannot stall.
    if (i >= MAX_LINT_BLOCKS || charsSeen >= MAX_LINT_CHARS) {
      limited = {
        reason: i >= MAX_LINT_BLOCKS ? 'blocks' : 'chars',
        lintedBlocks: i,
        totalBlocks: list.length,
      };
      break;
    }
    const block = list[i];
    const text = blockText(block);
    // Table text is added per cell below.
    charsSeen += text.length;

    if (block.type === 'heading') {
      const level = headingLevel(block);
      let j = i + 1;
      while (j < list.length && isFiller(list[j])) j++;
      const next = list[j];
      const endsSection =
        !next ||
        next.type === 'title' ||
        next.type === 'subtitle' ||
        (next.type === 'heading' && headingLevel(next) <= level);
      if (endsSection) {
        push(
          'empty-section',
          block,
          text,
          'This heading has no content beneath it; add body text or remove the heading.',
        );
      } else if (
        next.type === 'list-item' ||
        next.type === 'table' ||
        next.type === 'heading'
      ) {
        const what =
          next.type === 'heading'
            ? 'a subheading'
            : next.type === 'table'
              ? 'a table'
              : 'a list';
        push(
          'missing-lead',
          block,
          text,
          `This heading jumps straight into ${what}; add a lead paragraph that states the section's point first.`,
        );
      }

      const normalized = normalizeHeading(text);
      if (normalized !== null && GENERIC_HEADINGS.has(normalized)) {
        push(
          'generic-heading',
          block,
          text,
          `"${text.trim()}" is a generic heading; rewrite it to state the section's main point.`,
        );
      }

      if (level > MAX_HEADING_LEVEL) {
        push(
          'deep-heading',
          block,
          text,
          `Heading level ${level} is too deep to scan; flatten the structure to level ${MAX_HEADING_LEVEL} or shallower.`,
        );
      }
    }

    if (block.type === 'list-item') {
      const prev = list[i - 1];
      if (!prev || prev.type !== 'list-item') {
        let j = i;
        while (j < list.length && list[j].type === 'list-item') j++;
        const run = j - i;
        if (run > maxListRun) {
          push(
            'bullet-wall',
            block,
            text,
            `${run} consecutive list items form a wall of bullets; group them under subheadings or turn some into prose (max ${maxListRun}).`,
          );
        }
      }
    }

    if (block.type === 'table') {
      for (const cell of tableCells(block)) {
        charsSeen += cell.text.length;
        const n = countWords(cell.text.slice(0, MAX_BLOCK_TEXT));
        if (n > maxCellWords) {
          push(
            'long-cell',
            block,
            cell.text,
            `Cell (row ${cell.row + 1}, column ${cell.col + 1}) has ${n} words; keep cells under ${maxCellWords} words and move detail into body text.`,
            { row: cell.row, col: cell.col },
          );
        }
      }
    }

    if (block.type === 'paragraph') {
      const examined = text.slice(0, MAX_BLOCK_TEXT);
      const n = countWords(examined);
      const s = countSentences(examined);
      if (n > maxWords || s > maxSentences) {
        push(
          'long-paragraph',
          block,
          text,
          `This paragraph has ${n} words and ${s} sentences; split it so each paragraph makes one point (max ${maxSentences} sentences / ${maxWords} words).`,
        );
      }
    }

    if (block.type === 'paragraph' || block.type === 'list-item') {
      const prefix = text.trimStart().slice(0, CHANGE_NOTE_PREFIX);
      if (CHANGE_NOTE_PATTERNS.some((re) => re.test(prefix))) {
        push(
          'change-note',
          block,
          text,
          'This reads like an appended change note; fold the change into the body instead, since history lives in revisions.',
        );
      }
    }
  }

  return limited ? { findings, limited } : { findings };
}
