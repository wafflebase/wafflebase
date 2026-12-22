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

const CHANGE_NOTE_PATTERNS: RegExp[] = [
  /^v?\d+(\.\d+)+\s*(갱신|업데이트|수정|변경|update|updated|changes?)?\s*[:：]/i,
  /^(update|updated|edit|edited|changelog|change log|변경|변경사항|변경 사항|업데이트|갱신|수정|추가)\s*(\(.*?\))?\s*[:：]/i,
  new RegExp(`^(${DATE})\\s*(${CHANGE_KEYWORDS})\\s*[:：]`, 'i'),
  new RegExp(
    `^[(（[]\\s*((${DATE})\\s*)?(${CHANGE_KEYWORDS})\\s*[)）\\]]`,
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
// separates eojeol with spaces).
const CJK_CHAR = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;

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
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= EXCERPT_MAX
    ? flat
    : `${flat.slice(0, EXCERPT_MAX - 1)}…`;
}

function countWords(text: string): number {
  let total = 0;
  for (const token of text.split(/\s+/)) {
    if (!token) continue;
    const cjk = token.match(CJK_CHAR)?.length ?? 0;
    total += cjk > 20 ? Math.ceil(token.length / 2) : 1;
  }
  return total;
}

function countSentences(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  let count = 0;
  let segmentHasContent = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (!/\s/.test(ch)) segmentHasContent = true;
    if ('。！？'.includes(ch)) {
      if (segmentHasContent) count++;
      segmentHasContent = false;
      continue;
    }
    if (!'.!?'.includes(ch)) continue;
    // Absorb runs like "?!" or "..." and trailing closing quotes/brackets.
    let j = i + 1;
    while (j < trimmed.length && '.!?)"\'”’»」』]'.includes(trimmed[j])) j++;
    const atBoundary = j >= trimmed.length || /\s/.test(trimmed[j]);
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

function isAbbreviation(text: string, dotIndex: number): boolean {
  let start = dotIndex;
  while (start > 0 && !/\s/.test(text[start - 1])) start--;
  const word = text
    .slice(start, dotIndex)
    .toLowerCase()
    .replace(/^[("'“‘]+/, '');
  return ABBREVIATIONS.has(word);
}

function normalizeHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/^(?:\d+(?:\.\d+)*\.?|[ivxlc]+\.)\s*/, '')
    .replace(/[\s:：.。!！?？\-–—]+$/, '')
    .trim();
}

function headingLevel(block: Block): number {
  const level = Number((block as { headingLevel?: unknown }).headingLevel);
  return Number.isFinite(level) && level >= 1 ? level : 1;
}

function isBlank(block: Block): boolean {
  return block.type === 'paragraph' && blockText(block).trim() === '';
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

export function lintDocsBlocks(
  blocks: Block[],
  options: DocsLintOptions = {},
): DocsLintFinding[] {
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

  for (let i = 0; i < list.length; i++) {
    const block = list[i];
    const text = blockText(block);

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

      if (GENERIC_HEADINGS.has(normalizeHeading(text))) {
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
        const n = countWords(cell.text);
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
      const n = countWords(text);
      const s = countSentences(text);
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
      const trimmed = text.trim();
      if (CHANGE_NOTE_PATTERNS.some((re) => re.test(trimmed))) {
        push(
          'change-note',
          block,
          text,
          'This reads like an appended change note; fold the change into the body instead, since history lives in revisions.',
        );
      }
    }
  }

  return findings;
}
