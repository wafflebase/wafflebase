import {
  DEFAULT_BLOCK_STYLE,
  generateBlockId,
  type Block,
  type BlockStyle,
  type Inline,
  type InlineStyle,
} from '@wafflebase/docs';

/**
 * A small Markdown subset → slide text blocks, for agents writing slide text
 * through the API (`slides_build`, `slides_set_text format=markdown`).
 *
 * Slide text is the docs engine's `Block[]`; this produces exactly what the
 * editor and the PPTX importer write: `paragraph` and `list-item` blocks
 * (`listKind` / `listLevel`) with runs carrying `bold` / `italic` / `color`.
 * Every block starts from `base` — the element's own typography (a
 * placeholder's master font, size and colour) — so Markdown only adds
 * emphasis and structure, never resets the look.
 *
 * | Source                     | Result                                   |
 * |----------------------------|------------------------------------------|
 * | a line                     | one paragraph (blank lines only separate) |
 * | `- x` / `* x` / `+ x`      | bullet; each 2 leading spaces = one level |
 * | `1. x` / `1) x`            | numbered item, same nesting              |
 * | `# x` … `###### x`         | bold paragraph                           |
 * | `**b**` `*i*` `_i_`        | bold / italic                            |
 * | `[t]{color=#hex bg=#hex}`  | text colour / highlight                  |
 * | `[t](https://…)`           | link                                     |
 * | `\*`                       | a literal `*`                            |
 */

/** The typography every produced block starts from. */
export type RichTextBase = { inline: InlineStyle; block: BlockStyle };

const MAX_LIST_LEVEL = 8;
const BULLET = /^([ \t]*)([-*+])\s+(.*)$/;
const NUMBERED = /^([ \t]*)(\d{1,9})[.)]\s+(.*)$/;
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function markdownToBlocks(markdown: string, base: RichTextBase): Block[] {
  const blocks: Block[] = [];
  for (const line of markdown.split(/\r\n|\r|\n/)) {
    if (line.trim() === '') continue;
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    const list = bullet ?? numbered;
    if (list) {
      blocks.push({
        ...makeBlock(list[3], base, {}),
        type: 'list-item',
        listKind: bullet ? 'unordered' : 'ordered',
        listLevel: levelOf(list[1]),
      });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push(makeBlock(heading[1], base, { bold: true }));
      continue;
    }
    blocks.push(makeBlock(line.trim(), base, {}));
  }
  if (blocks.length === 0) blocks.push(makeBlock('', base, {}));
  return blocks;
}

/** Indent → list level: two spaces (or one tab) per level. */
function levelOf(indent: string): number {
  const width = [...indent].reduce((n, c) => n + (c === '\t' ? 2 : 1), 0);
  return Math.min(Math.floor(width / 2), MAX_LIST_LEVEL);
}

function makeBlock(text: string, base: RichTextBase, extra: InlineStyle): Block {
  const style = { ...base.inline, ...extra };
  const inlines = mergeRuns(parseInline(text, style));
  return {
    id: generateBlockId(),
    type: 'paragraph',
    inlines: inlines.length > 0 ? inlines : [{ text: '', style: { ...style } }],
    style: { ...DEFAULT_BLOCK_STYLE, ...base.block },
  };
}

/** Inline Markdown → runs, each carrying `style` plus its own emphasis. */
export function parseInline(src: string, style: InlineStyle): Inline[] {
  const out: Inline[] = [];
  let buf = '';
  const flush = () => {
    if (buf) out.push({ text: buf, style: { ...style } });
    buf = '';
  };
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '\\' && i + 1 < src.length && /[\\*_[\]{}()#`-]/.test(src[i + 1])) {
      buf += src[i + 1];
      i += 2;
      continue;
    }
    if (c === '*' && src[i + 1] === '*') {
      const end = src.indexOf('**', i + 2);
      if (end > i + 2) {
        flush();
        out.push(...parseInline(src.slice(i + 2, end), { ...style, bold: true }));
        i = end + 2;
        continue;
      }
    }
    if ((c === '*' || c === '_') && src[i + 1] && src[i + 1] !== ' ' && src[i + 1] !== c) {
      const opensWord = c === '*' || i === 0 || !/[A-Za-z0-9]/.test(src[i - 1]);
      const end = opensWord ? closingEmphasis(src, i + 1, c) : -1;
      if (end > 0) {
        flush();
        out.push(...parseInline(src.slice(i + 1, end), { ...style, italic: true }));
        i = end + 1;
        continue;
      }
    }
    if (c === '[') {
      const span = bracketSpan(src, i, style);
      if (span) {
        flush();
        out.push(...span.inlines);
        i = span.end;
        continue;
      }
    }
    buf += c;
    i++;
  }
  flush();
  return out;
}

/** Index of the single `ch` closing an emphasis opened before `from`, or -1. */
function closingEmphasis(src: string, from: number, ch: string): number {
  for (let j = from + 1; j < src.length; j++) {
    if (src[j] === '\\') {
      j++;
      continue;
    }
    if (src[j] !== ch) continue;
    // Skip both halves of a `**` pair nested inside `*…*`.
    if (src[j + 1] === ch) {
      j++;
      continue;
    }
    if (src[j - 1] === ' ') continue;
    if (ch === '_' && /[A-Za-z0-9]/.test(src[j + 1] ?? '')) continue;
    return j;
  }
  return -1;
}

/** `[text]{attrs}` or `[text](url)` at `start`; undefined when neither. */
function bracketSpan(
  src: string,
  start: number,
  style: InlineStyle,
): { inlines: Inline[]; end: number } | undefined {
  const close = src.indexOf(']', start + 1);
  if (close < 0) return undefined;
  const label = src.slice(start + 1, close);
  const next = src[close + 1];
  if (next === '{') {
    const end = src.indexOf('}', close + 2);
    if (end < 0) return undefined;
    const attrs = parseAttrs(src.slice(close + 2, end));
    if (!attrs) return undefined;
    return { inlines: parseInline(label, { ...style, ...attrs }), end: end + 1 };
  }
  if (next === '(') {
    const end = src.indexOf(')', close + 2);
    if (end < 0) return undefined;
    const url = src.slice(close + 2, end).trim();
    if (!/^https?:\/\/\S+$/i.test(url)) return undefined;
    return { inlines: parseInline(label, { ...style, href: url }), end: end + 1 };
  }
  return undefined;
}

/** `color=#hex bg=#hex` → run style; undefined on anything else. */
function parseAttrs(raw: string): InlineStyle | undefined {
  const style: InlineStyle = {};
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return undefined;
  for (const part of parts) {
    const m = /^(color|bg)=(#[0-9a-fA-F]+)$/.exec(part);
    if (!m || !HEX.test(m[2])) return undefined;
    const color = { kind: 'srgb' as const, value: expandHex(m[2]) };
    if (m[1] === 'color') style.color = color;
    else style.backgroundColor = color;
  }
  return style;
}

function expandHex(hex: string): string {
  if (hex.length === 4) {
    return `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`.toUpperCase();
  }
  return hex.toUpperCase();
}

/** Join neighbouring runs whose styles are equal. */
function mergeRuns(runs: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const run of runs) {
    const prev = out[out.length - 1];
    if (prev && JSON.stringify(prev.style) === JSON.stringify(run.style)) {
      prev.text += run.text;
    } else {
      out.push({ text: run.text, style: run.style });
    }
  }
  return out;
}
