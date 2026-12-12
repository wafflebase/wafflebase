/**
 * Slack-style chat markdown: a hand-written, linear parser from a plain-text
 * chat body to a small AST (`docs/design/chat-markdown.md` § Grammar).
 *
 * Two layers. Blocks split the body into lines and classify them (code
 * fences, `>` / `>>>` quotes, `-` / `1.` lists, `#` bold lines, paragraphs);
 * inlines are scanned left to right inside each non-code line. Inline
 * formatting never crosses a line break, which keeps the scan linear and
 * stops one stray `*` from bolding the rest of a message.
 *
 * Pure: no DOM, no environment access, never throws. Every per-line lookup
 * ("the next `]` after here", "the next backtick run of length n") is
 * precomputed once per line, so no input makes the scan quadratic, and no
 * regex with nested quantifiers runs on user input.
 */

import { DOCUMENT_PATH_SOURCE } from '../document-link';

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'mention'; userId: string; username: string }
  /**
   * `:name:` with a syntactically valid custom-emoji name. Whether the name
   * exists is the renderer's call; an unknown one draws as its text.
   */
  | { t: 'emoji'; name: string }
  /** A bare link; `start` is its offset in the body. */
  | { t: 'link'; url: string; start: number }
  /** `[label](url)`; `start` is the url's offset in the body. */
  | { t: 'named'; url: string; label: string; start: number }
  | { t: 'strong' | 'em' | 'strike'; c: Inline[] };

export type ListBlock = {
  t: 'list';
  ordered: boolean;
  start: number;
  items: ListItem[];
};

export type Block =
  /** Newlines are kept inside the text. */
  | { t: 'para'; c: Inline[] }
  | { t: 'boldline'; c: Inline[] }
  /** Lines joined by '\n'. */
  | { t: 'quote'; c: Inline[] }
  | { t: 'fence'; lang: string | null; v: string; closed: boolean }
  | ListBlock;

export interface ListItem {
  c: Inline[];
  /** The nested list under this item, if any. */
  children: ListBlock | null;
}

/** A parse plus the body ranges, `[start, end)`, that are code. */
export interface ChatParse {
  blocks: Block[];
  code: Array<[number, number]>;
}

/** Characters a backslash escapes inline (`\*` shows `*`). */
const ESCAPABLE = '`*_~[';
/** Trailing sentence punctuation a bare link sheds (`*` and `~` too). */
const TRAILING = '.,!?;:\'")]*~';
/** What ends a bare URL, as `URL_RE`'s `[^\s<>"]` has it. */
const URL_STOP = '<>"';
const LANG = /^[A-Za-z0-9_+#.-]{1,20}$/;
const ITEM = /^([ \t]*)(?:([-*+•])|(\d{1,3})[.)]) /;
const BOLD_LINE = /^#{1,3} /;
const MAX_LABEL = 200;
const MAX_LIST_DEPTH = 3;
/** What may sit right before a `:name:` opener (besides line start). */
const EMOJI_LEAD = '(*_~';
/** What may sit right after a `:name:` closer (besides line end). */
const EMOJI_TRAIL = '.,!?;)*_~';
/** The longest custom-emoji name (`CUSTOM_EMOJI_NAME`). */
const MAX_EMOJI_NAME = 32;

function isSpace(ch: string | undefined): boolean {
  return ch !== undefined && /\s/.test(ch);
}

function isAsciiAlnum(ch: string | undefined): boolean {
  if (ch === undefined) return false;
  const c = ch.charCodeAt(0);
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
}

function runLength(s: string, i: number, ch: string): number {
  let j = i;
  while (s[j] === ch) j += 1;
  return j - i;
}

/** End of `s` with trailing spaces and tabs dropped. */
function trimmedEnd(s: string): number {
  let e = s.length;
  while (e > 0 && (s[e - 1] === ' ' || s[e - 1] === '\t')) e -= 1;
  return e;
}

/**
 * Where a line closes a fence of `n` backticks: the index of the run of
 * exactly `n` backticks that ends it (trailing spaces allowed), else -1.
 */
function closingRun(line: string, n: number): number {
  const e = trimmedEnd(line);
  let k = e;
  while (k > 0 && line[k - 1] === '`') k -= 1;
  return e - k === n ? k : -1;
}

type Kind = 'strong' | 'em' | 'strike';
const KIND_BIT: Record<Kind, number> = { strong: 1, em: 2, strike: 4 };

type Node =
  | Exclude<Inline, { t: Kind }>
  | { t: 'delim'; v: string }
  | { t: Kind; c: Node[]; mask: number };

type Fmt = Extract<Node, { mask: number }>;

function isFmt(node: Node): node is Fmt {
  return node.t === 'strong' || node.t === 'em' || node.t === 'strike';
}

function maskOf(node: Node): number {
  return isFmt(node) ? node.mask : 0;
}

/**
 * `content` with every `kind` node inside it unwrapped, so formatting never
 * nests within one kind (`**a *b* c**` is one bold run) and the inline depth
 * stays bounded by the three kinds.
 */
function unwrap(content: Node[], kind: Kind): Node[] {
  const bit = KIND_BIT[kind];
  if (!content.some((n) => maskOf(n) & bit)) return content;
  const out: Node[] = [];
  for (const node of content) {
    if (!(maskOf(node) & bit)) {
      out.push(node);
    } else if (node.t === kind) {
      out.push(...unwrap(node.c, kind));
    } else if (isFmt(node)) {
      const c = unwrap(node.c, kind);
      out.push({
        t: node.t,
        c,
        mask: c.reduce((m, n) => m | maskOf(n), KIND_BIT[node.t]),
      });
    }
  }
  return out;
}

function finish(nodes: Node[]): Inline[] {
  const out: Inline[] = [];
  for (const node of nodes) {
    let next: Inline;
    if (node.t === 'delim') next = { t: 'text', v: node.v };
    else if (isFmt(node)) next = { t: node.t, c: finish(node.c) };
    else next = node;
    const last = out[out.length - 1];
    if (next.t === 'text' && last?.t === 'text') {
      out[out.length - 1] = { t: 'text', v: last.v + next.v };
    } else if (next.t !== 'text' || next.v !== '') {
      out.push(next);
    }
  }
  return out;
}

const PATH_RE = new RegExp(`${DOCUMENT_PATH_SOURCE}(?![0-9A-Za-z-])`, 'y');

/** Per-line "next occurrence at or after k" tables, built on first use. */
class LineIndex {
  private readonly n: number;
  private bracket?: Int32Array;
  private paren?: Int32Array;
  private stop?: Int32Array;
  private token?: Int32Array;
  private runs?: Map<number, number[]>;
  private runPtr = new Map<number, number>();

  constructor(private readonly line: string) {
    this.n = line.length;
  }

  private next(test: (ch: string) => boolean): Int32Array {
    const { line, n } = this;
    const out = new Int32Array(n + 2);
    out[n] = n;
    out[n + 1] = n;
    for (let k = n - 1; k >= 0; k -= 1) {
      out[k] = test(line[k]) ? k : out[k + 1];
    }
    return out;
  }

  /** The first `]` at or after `k`, or the line length. */
  nextBracket(k: number): number {
    this.bracket ??= this.next((ch) => ch === ']');
    return this.bracket[Math.min(k, this.n)];
  }

  /** The first `)` at or after `k`, or the line length. */
  nextParen(k: number): number {
    this.paren ??= this.next((ch) => ch === ')');
    return this.paren[Math.min(k, this.n)];
  }

  /** The first character a URL cannot hold at or after `k`. */
  nextStop(k: number): number {
    this.stop ??= this.next((ch) => /\s/.test(ch) || URL_STOP.includes(ch));
    return this.stop[Math.min(k, this.n)];
  }

  /** End (exclusive) of the mention token starting at `p`, or -1. */
  tokenAt(p: number): number {
    const { line, n } = this;
    if (line[p] !== '@' || line[p + 1] !== '[') return -1;
    const b = this.nextBracket(p + 2);
    if (b >= n || line[b + 1] !== '(') return -1;
    const c = this.nextParen(b + 2);
    return c >= n ? -1 : c + 1;
  }

  /** The first position at or after `k` where a mention token starts. */
  nextToken(k: number): number {
    if (!this.token) {
      const { n } = this;
      const out = new Int32Array(n + 2);
      out[n] = n;
      out[n + 1] = n;
      for (let p = n - 1; p >= 0; p -= 1) {
        out[p] = this.tokenAt(p) >= 0 ? p : out[p + 1];
      }
      this.token = out;
    }
    return this.token[Math.min(k, this.n)];
  }

  /**
   * The start of the next maximal backtick run of exactly `len` at or after
   * `from`, or -1. Calls come with a non-decreasing `from` per length, so
   * each length's pointer only moves forward.
   */
  nextRun(len: number, from: number): number {
    if (!this.runs) {
      this.runs = new Map();
      const { line, n } = this;
      for (let k = 0; k < n; ) {
        if (line[k] !== '`') {
          k += 1;
          continue;
        }
        const l = runLength(line, k, '`');
        const list = this.runs.get(l);
        if (list) list.push(k);
        else this.runs.set(l, [k]);
        k += l;
      }
    }
    const list = this.runs.get(len);
    if (!list) return -1;
    let ptr = this.runPtr.get(len) ?? 0;
    while (ptr < list.length && list[ptr] < from) ptr += 1;
    this.runPtr.set(len, ptr);
    return ptr < list.length ? list[ptr] : -1;
  }
}

function isEmojiNameChar(ch: string | undefined): boolean {
  if (ch === undefined) return false;
  const c = ch.charCodeAt(0);
  return (
    (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || ch === '_' || ch === '-'
  );
}

/**
 * The closing colon of a `:name:` shape opening at `i` — a colon, a name
 * `CUSTOM_EMOJI_NAME` accepts, a colon — or -1. Only the shape: the
 * characters around it are the caller's to judge.
 */
function emojiShapeClose(line: string, i: number): number {
  if (line[i] !== ':') return -1;
  let j = i + 1;
  while (j - i - 1 <= MAX_EMOJI_NAME && isEmojiNameChar(line[j])) j += 1;
  const len = j - i - 1;
  return line[j] === ':' && len >= 2 && len <= MAX_EMOJI_NAME ? j : -1;
}

/**
 * The closing colons of the run of `:name:` atoms opening at `i`, or null.
 * The opener sits at line start or after whitespace, `(` or an emphasis
 * marker; the last closer sits at line end or before whitespace, `.,!?;)`
 * or an emphasis marker. Atoms may touch (`:aa::bb:`, as in Slack), so
 * `10:30:45`, `a:b:c` and `::` stay text. Linear: a failed run leaves no
 * colon inside it that can open one.
 */
function emojiRun(line: string, i: number): number[] | null {
  const lead = i === 0 ? undefined : line[i - 1];
  if (lead !== undefined && !isSpace(lead) && !EMOJI_LEAD.includes(lead)) {
    return null;
  }
  const closers: number[] = [];
  let k = i;
  for (;;) {
    const close = emojiShapeClose(line, k);
    if (close < 0) return null;
    closers.push(close);
    const after = line[close + 1];
    if (after === ':') {
      k = close + 1;
      continue;
    }
    if (after === undefined || isSpace(after) || EMOJI_TRAIL.includes(after)) {
      return closers;
    }
    return null;
  }
}

/** Trailing punctuation dropped from a link that runs `[start, end)`. */
function trimLink(line: string, start: number, end: number): number {
  let e = end;
  while (e > start && TRAILING.includes(line[e - 1])) e -= 1;
  return e;
}

interface InlineResult {
  inlines: Inline[];
  /** A backtick run that opened no code span (the caret helpers' cue). */
  unmatchedTick: boolean;
}

/**
 * Inlines of one line. `base` is the line's offset in the body, for link
 * offsets and code ranges.
 */
function scanInline(
  line: string,
  base: number,
  code: Array<[number, number]> | null,
): InlineResult {
  const n = line.length;
  const idx = new LineIndex(line);
  const nodes: Node[] = [];
  const stacks: Record<Kind, Array<{ index: number; len: number }>> = {
    strong: [],
    em: [],
    strike: [],
  };
  let unmatchedTick = false;
  let textStart = 0;
  // Where the last mention token ended: a document path right after one
  // starts a link, as it did when mentions were split out first.
  let mentionEnd = -1;
  const flush = (end: number) => {
    if (end > textStart) {
      nodes.push({ t: 'text', v: line.slice(textStart, end) });
    }
  };

  let i = 0;
  while (i < n) {
    const ch = line[i];

    // 1. Escape.
    if (ch === '\\') {
      const next = line[i + 1];
      if (next !== undefined && ESCAPABLE.includes(next)) {
        flush(i);
        nodes.push({ t: 'text', v: next });
        i += 2;
        textStart = i;
        continue;
      }
      i += 1;
      continue;
    }

    // 2. Code span.
    if (ch === '`') {
      const len = runLength(line, i, '`');
      const close = idx.nextRun(len, i + len);
      if (close < 0) {
        unmatchedTick = true;
        i += len;
        continue;
      }
      flush(i);
      let v = line.slice(i + len, close);
      if (
        v.length >= 2 &&
        v[0] === ' ' &&
        v[v.length - 1] === ' ' &&
        v.trim()
      ) {
        v = v.slice(1, -1);
      }
      nodes.push({ t: 'code', v });
      code?.push([base + i, base + close + len]);
      i = close + len;
      textStart = i;
      continue;
    }

    // 3. Mention token.
    if (ch === '@') {
      const end = idx.tokenAt(i);
      if (end >= 0) {
        flush(i);
        const b = idx.nextBracket(i + 2);
        nodes.push({
          t: 'mention',
          username: line.slice(i + 2, b),
          userId: line.slice(b + 2, end - 1),
        });
        i = end;
        mentionEnd = end;
        textStart = i;
        continue;
      }
      i += 1;
      continue;
    }

    // 3a. Custom emoji. After code and mentions, before links; `:` starts
    // no other rule, so `https://…:x:` is still the link's.
    if (ch === ':') {
      const closers = emojiRun(line, i);
      if (closers) {
        flush(i);
        let open = i;
        for (const close of closers) {
          nodes.push({ t: 'emoji', name: line.slice(open + 1, close) });
          open = close + 1;
        }
        i = closers[closers.length - 1] + 1;
        textStart = i;
        continue;
      }
      i += 1;
      continue;
    }

    // 4. Named link. Refused when a mention token starts inside it, so a
    // token is a mention wherever it sits outside code — the rule the
    // server's mention reading assumes.
    if (ch === '[') {
      const b = idx.nextBracket(i + 1);
      const c = b < n && line[b + 1] === '(' ? idx.nextParen(b + 2) : n;
      if (
        b < n &&
        b - (i + 1) >= 1 &&
        b - (i + 1) <= MAX_LABEL &&
        c < n &&
        idx.nextToken(i + 1) >= c &&
        validNamedUrl(line, idx, b + 2, c)
      ) {
        flush(i);
        nodes.push({
          t: 'named',
          label: line.slice(i + 1, b),
          url: line.slice(b + 2, c),
          start: base + b + 2,
        });
        i = c + 1;
        textStart = i;
        continue;
      }
      i += 1;
      continue;
    }

    // 5. Bare link.
    if (ch === 'h' || ch === '/') {
      const end = bareLinkEnd(line, idx, i, i === mentionEnd);
      if (end > i) {
        flush(i);
        nodes.push({ t: 'link', url: line.slice(i, end), start: base + i });
        i = end;
        textStart = i;
        continue;
      }
      i += 1;
      continue;
    }

    // 6–8. Emphasis delimiters.
    if (ch === '*' || ch === '_' || ch === '~') {
      const len = runLength(line, i, ch);
      const valid = ch === '*' ? len <= 3 : ch === '_' ? len === 1 : len <= 2;
      const prev = i > 0 ? line[i - 1] : undefined;
      const next = i + len < n ? line[i + len] : undefined;
      const canOpen =
        valid && !isAsciiAlnum(prev) && next !== undefined && !isSpace(next);
      const canClose =
        valid &&
        prev !== undefined &&
        !isSpace(prev) &&
        (next === undefined || !isAsciiAlnum(next));
      if (!canOpen && !canClose) {
        i += len;
        continue;
      }
      flush(i);
      const kind: Kind = ch === '*' ? 'strong' : ch === '_' ? 'em' : 'strike';
      const stack = stacks[kind];
      const top = stack[stack.length - 1];
      if (canClose && top && top.len === len) {
        stack.pop();
        for (const other of Object.values(stacks)) {
          while (other.length && other[other.length - 1].index > top.index) {
            other.pop();
          }
        }
        const content = unwrap(nodes.splice(top.index + 1), kind);
        nodes.pop(); // the opener
        nodes.push({
          t: kind,
          c: content,
          mask: content.reduce((m, x) => m | maskOf(x), KIND_BIT[kind]),
        });
      } else {
        nodes.push({ t: 'delim', v: line.slice(i, i + len) });
        if (canOpen) stack.push({ index: nodes.length - 1, len });
      }
      i += len;
      textStart = i;
      continue;
    }

    i += 1;
  }
  flush(n);
  return { inlines: finish(nodes), unmatchedTick };
}

/** Whether `line[s, e)` is a named link's url: http(s) or a document path. */
function validNamedUrl(
  line: string,
  idx: LineIndex,
  s: number,
  e: number,
): boolean {
  if (line.startsWith('https://', s) || line.startsWith('http://', s)) {
    const body = s + (line[s + 4] === 's' ? 8 : 7);
    return e > body && idx.nextStop(s) >= e;
  }
  if (line[s] !== '/') return false;
  PATH_RE.lastIndex = s;
  if (!PATH_RE.test(line)) return false;
  const after = PATH_RE.lastIndex;
  if (after === e) return true;
  if (after > e || (line[after] !== '?' && line[after] !== '#')) return false;
  return idx.nextStop(after) >= e;
}

/**
 * Where a bare link starting at `i` ends (exclusive), or `i` for none: an
 * http(s) URL anywhere, or a document path at line start, right after a
 * mention token, or after whitespace, `(` or `<` — `message-body.tsx`'s old
 * `URL_RE`. A link stops
 * before a mention token inside it (as the old renderer, which split
 * mentions out first, had it) and sheds trailing punctuation.
 */
function bareLinkEnd(
  line: string,
  idx: LineIndex,
  i: number,
  afterMention: boolean,
): number {
  let bodyStart: number;
  let end: number;
  if (line[i] === 'h') {
    if (line.startsWith('https://', i)) bodyStart = i + 8;
    else if (line.startsWith('http://', i)) bodyStart = i + 7;
    else return i;
    end = idx.nextStop(bodyStart);
  } else {
    const lead = i === 0 ? undefined : line[i - 1];
    if (lead !== undefined && !afterMention && !/[\s(<]/.test(lead)) return i;
    PATH_RE.lastIndex = i;
    if (!PATH_RE.test(line)) return i;
    bodyStart = PATH_RE.lastIndex;
    end =
      line[bodyStart] === '?' || line[bodyStart] === '#'
        ? idx.nextStop(bodyStart)
        : bodyStart;
  }
  end = Math.min(end, idx.nextToken(i));
  if (line[i] === 'h' && end <= bodyStart) return i;
  if (line[i] === '/' && end < bodyStart) return i;
  return trimLink(line, i, end);
}

interface Line {
  text: string;
  start: number;
}

function splitLines(body: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  for (;;) {
    const nl = body.indexOf('\n', start);
    if (nl < 0) {
      lines.push({ text: body.slice(start), start });
      return lines;
    }
    lines.push({ text: body.slice(start, nl), start });
    start = nl + 1;
  }
}

type LineKind = 'fence' | 'rest-quote' | 'quote' | 'boldline' | 'item' | 'para';

function classify(text: string): LineKind {
  if (text.startsWith('```')) return 'fence';
  if (text.startsWith('>>>')) return 'rest-quote';
  if (text === '>' || text.startsWith('> ')) return 'quote';
  if (BOLD_LINE.test(text)) return 'boldline';
  if (ITEM.test(text)) return 'item';
  return 'para';
}

/** Inlines of several lines, joined by newline text. */
function joinLines(
  parts: Array<{ text: string; base: number }>,
  code: Array<[number, number]> | null,
): Inline[] {
  const out: Inline[] = [];
  parts.forEach((part, k) => {
    const inlines = scanInline(part.text, part.base, code).inlines;
    if (k > 0) inlines.unshift({ t: 'text', v: '\n' });
    for (const next of inlines) {
      const last = out[out.length - 1];
      if (next.t === 'text' && last?.t === 'text') {
        out[out.length - 1] = { t: 'text', v: last.v + next.v };
      } else {
        out.push(next);
      }
    }
  });
  return out;
}

interface RawItem {
  ordered: boolean;
  number: number;
  level: number;
  text: string;
  base: number;
}

function buildLists(
  items: RawItem[],
  code: Array<[number, number]> | null,
): ListBlock[] {
  const out: ListBlock[] = [];
  let stack: ListBlock[] = [];
  for (const raw of items) {
    const item: ListItem = {
      c: scanInline(raw.text, raw.base, code).inlines,
      children: null,
    };
    const level =
      stack.length === 0
        ? 0
        : Math.min(raw.level, stack.length, MAX_LIST_DEPTH - 1);
    if (
      stack.length === 0 ||
      (level === 0 && stack[0].ordered !== raw.ordered)
    ) {
      const list: ListBlock = {
        t: 'list',
        ordered: raw.ordered,
        start: raw.ordered ? raw.number : 1,
        items: [item],
      };
      out.push(list);
      stack = [list];
    } else if (level === stack.length) {
      const parent = stack[stack.length - 1];
      const child: ListBlock = {
        t: 'list',
        ordered: raw.ordered,
        start: raw.ordered ? raw.number : 1,
        items: [item],
      };
      parent.items[parent.items.length - 1].children = child;
      stack.push(child);
    } else {
      stack.length = level + 1;
      stack[level].items.push(item);
    }
  }
  return out;
}

function indentLevel(indent: string): number {
  let width = 0;
  for (const ch of indent) width += ch === '\t' ? 2 : 1;
  return Math.floor(width / 2);
}

/** Parse a body, collecting its code ranges into `code` when given. */
export function parseBody(
  body: string,
  code: Array<[number, number]> | null = null,
): Block[] {
  const lines = splitLines(body);
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const { text, start } = lines[i];
    const kind = classify(text);

    if (kind === 'fence') {
      const n = runLength(text, 0, '`');
      const rest = text.slice(n);
      const same = rest ? closingRun(rest, n) : -1;
      if (same >= 0) {
        blocks.push({
          t: 'fence',
          lang: null,
          v: rest.slice(0, same),
          closed: true,
        });
        code?.push([start, start + text.length]);
        i += 1;
        continue;
      }
      const head = rest.slice(0, trimmedEnd(rest));
      const lang = LANG.test(head) ? head : null;
      const content: string[] = head && !lang ? [rest] : [];
      let j = i + 1;
      let closed = false;
      for (; j < lines.length; j += 1) {
        const k = closingRun(lines[j].text, n);
        if (k >= 0) {
          if (k > 0) content.push(lines[j].text.slice(0, k));
          closed = true;
          break;
        }
        content.push(lines[j].text);
      }
      const last = closed ? lines[j] : lines[lines.length - 1];
      blocks.push({ t: 'fence', lang, v: content.join('\n'), closed });
      code?.push([start, last.start + last.text.length]);
      i = closed ? j + 1 : lines.length;
      continue;
    }

    if (kind === 'rest-quote') {
      const first = text.startsWith('>>> ') ? 4 : 3;
      const parts = [{ text: text.slice(first), base: start + first }];
      for (let j = i + 1; j < lines.length; j += 1) {
        parts.push({ text: lines[j].text, base: lines[j].start });
      }
      blocks.push({ t: 'quote', c: joinLines(parts, code) });
      break;
    }

    if (kind === 'quote') {
      const parts: Array<{ text: string; base: number }> = [];
      while (i < lines.length && classify(lines[i].text) === 'quote') {
        const line = lines[i];
        parts.push({ text: line.text.slice(2), base: line.start + 2 });
        i += 1;
      }
      blocks.push({ t: 'quote', c: joinLines(parts, code) });
      continue;
    }

    if (kind === 'boldline') {
      const skip = text.indexOf(' ') + 1;
      blocks.push({
        t: 'boldline',
        c: scanInline(text.slice(skip), start + skip, code).inlines,
      });
      i += 1;
      continue;
    }

    if (kind === 'item') {
      const items: RawItem[] = [];
      while (i < lines.length) {
        const line = lines[i];
        const m = ITEM.exec(line.text);
        if (!m || classify(line.text) !== 'item') break;
        items.push({
          ordered: m[3] !== undefined,
          number: m[3] !== undefined ? Number(m[3]) : 1,
          level: indentLevel(m[1]),
          text: line.text.slice(m[0].length),
          base: line.start + m[0].length,
        });
        i += 1;
      }
      blocks.push(...buildLists(items, code));
      continue;
    }

    // Paragraph: a run of lines that are none of the above. A backslash at
    // line start escapes a block marker and is hidden.
    const parts: Array<{ text: string; base: number }> = [];
    while (i < lines.length) {
      const line = lines[i];
      if (classify(line.text) !== 'para') break;
      const escaped =
        line.text[0] === '\\' && classify(line.text.slice(1)) !== 'para';
      parts.push(
        escaped
          ? { text: line.text.slice(1), base: line.start + 1 }
          : { text: line.text, base: line.start },
      );
      i += 1;
    }
    blocks.push({ t: 'para', c: joinLines(parts, code) });
  }
  return blocks;
}

/**
 * Whether `line` holds a backtick run that opened no code span: typed up to
 * the caret, it means the caret sits in a code span still being typed.
 */
export function lineHasOpenTick(line: string): boolean {
  return scanInline(line, 0, null).unmatchedTick;
}

export function parseWithCode(body: string): ChatParse {
  const code: Array<[number, number]> = [];
  const blocks = parseBody(body, code);
  return { blocks, code };
}
