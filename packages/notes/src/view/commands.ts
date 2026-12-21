import { ensureSyntaxTree, language, syntaxTree } from '@codemirror/language';
import { EditorSelection, type EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { computeListState, type NoteListKind } from './list-commands.js';

/**
 * Markdown formatting state at the current selection: the inline formats
 * around it plus the block-level list state of the lines it covers. The
 * toolbar reads both from the one selection-change subscription.
 */
export interface NoteInlineFormats {
  bold: boolean;
  italic: boolean;
  strikethrough: boolean;
  /** Inline code: the selection is wrapped in single backticks. */
  code: boolean;
  link: boolean;
  /** The list kind shared by every selected line, or `null` if they differ. */
  list: NoteListKind | null;
  /** Whether the selected list lines can nest one level deeper. */
  canIndent: boolean;
  /** Whether the selected list lines can move one level out. */
  canOutdent: boolean;
  /**
   * Heading level (1–6) of the line holding the caret, or 0 for a plain
   * paragraph line. Read from the caret line only, like a word processor's
   * style picker reads the paragraph the caret is in.
   */
  heading: NoteHeadingLevel;
}

/** A markdown ATX heading level, or 0 for "Normal text". */
export type NoteHeadingLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/**
 * The part of a line that says which *container* it lives in — blockquote
 * markers, indent, a list marker and a task checkbox — followed by an optional
 * ATX heading marker. A heading is applied after the container prefix, so
 * styling a quoted or listed line keeps it in its quote or list
 * (`> ## Title`, `- ## Title`) instead of lifting it out.
 */
const HEADING_PREFIX_RE =
  /^((?:[ \t]*>[ \t]?)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?)(#{1,6}(?:[ \t]+|$))?/;

/**
 * Whether `pos` sits inside a fenced or indented code block. A `#` there is
 * code (a shell comment, a C preprocessor line), not a heading, so heading
 * state ignores it and `setHeading` leaves the line alone. Read from the
 * parsed tree; a mount without the markdown language has none and treats
 * every line as prose.
 */
type Tree = ReturnType<typeof syntaxTree>;

function inCode(tree: Tree, pos: number): boolean {
  const inner = tree.resolveInner(pos, 1);
  for (let node: typeof inner | null = inner; node; node = node.parent) {
    if (node.name === 'FencedCode' || node.name === 'CodeBlock') return true;
  }
  return false;
}

function headingOf(state: EditorState, pos: number): NoteHeadingLevel {
  // The caret line is in the viewport, which CodeMirror always parses.
  if (inCode(syntaxTree(state), pos)) return 0;
  const text = state.doc.lineAt(pos).text;
  const marker = HEADING_PREFIX_RE.exec(text)?.[2] ?? '';
  return marker.replace(/[ \t]+$/, '').length as NoteHeadingLevel;
}

/**
 * Whether the main selection is immediately surrounded by `marker` — either the
 * markers sit just outside the selection, or the selection itself begins and
 * ends with them.
 */
function surroundedBy(state: EditorState, marker: string): boolean {
  const { from, to } = state.selection.main;
  const mlen = marker.length;
  const before = state.sliceDoc(Math.max(0, from - mlen), from);
  const after = state.sliceDoc(to, Math.min(state.doc.length, to + mlen));
  if (before === marker && after === marker) return true;
  const selected = state.sliceDoc(from, to);
  return (
    selected.length >= 2 * mlen &&
    selected.startsWith(marker) &&
    selected.endsWith(marker)
  );
}

const LINK_RE = /\[[^\]]*\]\([^)]*\)/g;

/** The markdown link `[text](url)` containing the cursor, if any. */
function linkAtCursor(
  state: EditorState,
): { from: number; to: number; text: string } | null {
  const { from } = state.selection.main;
  const line = state.doc.lineAt(from);
  LINK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = LINK_RE.exec(line.text))) {
    const start = line.from + m.index;
    const end = start + m[0].length;
    if (from >= start && from <= end) {
      const label = m[0].match(/^\[([^\]]*)\]/);
      return { from: start, to: end, text: label ? label[1] : '' };
    }
  }
  return null;
}

/**
 * The `*` emphasis markers around the main selection. Bold (`**`) and italic
 * (`*`) share the character, so they are read together as one run: 1 star is
 * italic, 2 bold, 3 both. `outside` counts the stars hugging the selection on
 * both sides, `inside` those the selection itself starts and ends with.
 */
function starRun(state: EditorState): { outside: number; inside: number } {
  const { from, to } = state.selection.main;
  const isStar = (pos: number) => state.sliceDoc(pos, pos + 1) === '*';
  const start = state.doc.lineAt(from).from;
  let before = 0;
  while (from - before > start && isStar(from - before - 1)) before++;
  const end = state.doc.lineAt(to).to;
  let after = 0;
  while (to + after < end && isStar(to + after)) after++;
  const selected = state.sliceDoc(from, to);
  const lead = /^\**/.exec(selected)![0].length;
  const trail = /\**$/.exec(selected)![0].length;
  return {
    outside: Math.min(before, after),
    inside: Math.min(lead, trail, Math.floor(selected.length / 2)),
  };
}

export function computeActiveFormats(state: EditorState): NoteInlineFormats {
  const { outside, inside } = starRun(state);
  const stars = outside + inside;
  const list = computeListState(state);
  return {
    bold: stars >= 2,
    italic: stars % 2 === 1,
    strikethrough: surroundedBy(state, '~~'),
    code: surroundedBy(state, '`'),
    link: linkAtCursor(state) !== null,
    list: list.kind,
    canIndent: list.canIndent,
    canOutdent: list.canOutdent,
    heading: headingOf(
      state,
      state.doc.lineAt(state.selection.main.head).from,
    ),
  };
}

/**
 * Toggle bold (`size` 2) or italic (`size` 1) by the star count around the
 * selection, so one never undoes the other: Mod+I on `**word**` makes
 * `***word***` rather than stripping a star off the bold, and Mod+B on
 * `***word***` leaves `*word*`. Stars come off the outside run first, then
 * off the selection's own ends.
 */
function toggleStars(view: EditorView, size: 1 | 2): void {
  const { state } = view;
  const { outside, inside } = starRun(state);
  const stars = outside + inside;
  const active = size === 2 ? stars >= 2 : stars % 2 === 1;
  if (!active) {
    toggleWrap(view, '*'.repeat(size), true);
    return;
  }
  const { from, to } = state.selection.main;
  const out = Math.min(outside, size);
  const inn = size - out;
  const changes = [
    { from: from - out, to: from + inn, insert: '' },
    { from: to - inn, to: to + out, insert: '' },
  ];
  view.dispatch(
    state.update({
      changes,
      selection: EditorSelection.range(from - out, to - out - 2 * inn),
      userEvent: 'delete',
    }),
  );
  view.focus();
}

/** Toggle a symmetric inline marker (`**`, `*`, `~~`) around the selection. */
function toggleWrap(view: EditorView, marker: string, wrapOnly = false): void {
  const { state } = view;
  const { from, to } = state.selection.main;
  const mlen = marker.length;
  const before = state.sliceDoc(Math.max(0, from - mlen), from);
  const after = state.sliceDoc(to, Math.min(state.doc.length, to + mlen));
  const selected = state.sliceDoc(from, to);

  if (!wrapOnly && before === marker && after === marker) {
    // Unwrap markers sitting just outside the selection.
    view.dispatch(
      state.update({
        changes: [
          { from: from - mlen, to: from, insert: '' },
          { from: to, to: to + mlen, insert: '' },
        ],
        selection: EditorSelection.range(from - mlen, to - mlen),
        userEvent: 'delete',
      }),
    );
  } else if (
    !wrapOnly &&
    selected.length >= 2 * mlen &&
    selected.startsWith(marker) &&
    selected.endsWith(marker)
  ) {
    // Unwrap markers inside the selection.
    const inner = selected.slice(mlen, selected.length - mlen);
    view.dispatch(
      state.update({
        changes: { from, to, insert: inner },
        selection: EditorSelection.range(from, from + inner.length),
        userEvent: 'delete',
      }),
    );
  } else {
    // Wrap; place the cursor between the markers for an empty selection.
    view.dispatch(
      state.update({
        changes: { from, to, insert: marker + selected + marker },
        selection:
          from === to
            ? EditorSelection.cursor(from + mlen)
            : EditorSelection.range(from + mlen, to + mlen),
        userEvent: 'input',
      }),
    );
  }
  view.focus();
}

export function toggleBold(view: EditorView): void {
  toggleStars(view, 2);
}
export function toggleItalic(view: EditorView): void {
  toggleStars(view, 1);
}
export function toggleInlineCode(view: EditorView): void {
  toggleWrap(view, '`');
}
export function toggleStrikethrough(view: EditorView): void {
  toggleWrap(view, '~~');
}

/** Wrap the selection as a link, or unwrap the link under the cursor. */
export function toggleLink(view: EditorView): void {
  const { state } = view;
  const existing = linkAtCursor(state);
  if (existing) {
    view.dispatch(
      state.update({
        changes: { from: existing.from, to: existing.to, insert: existing.text },
        selection: EditorSelection.range(
          existing.from,
          existing.from + existing.text.length,
        ),
        userEvent: 'delete',
      }),
    );
    view.focus();
    return;
  }
  const { from, to } = state.selection.main;
  const text = state.sliceDoc(from, to) || 'text';
  const insert = `[${text}](url)`;
  const urlFrom = from + 1 + text.length + 2; // "[" + text + "]("
  view.dispatch(
    state.update({
      changes: { from, to, insert },
      selection: EditorSelection.range(urlFrom, urlFrom + 3), // select "url"
      userEvent: 'input',
    }),
  );
  view.focus();
}

/**
 * Escape the characters that would break out of a markdown image's alt text.
 * The alt comes from a filename, which may legitimately contain brackets or
 * backslashes, and — on Linux, where a newline is a legal filename byte — line
 * breaks too. Collapsing those keeps a hostile name from splitting the image
 * across two lines.
 */
function escapeAlt(alt: string): string {
  return alt.replace(/[\\[\]]/g, (c) => `\\${c}`).replace(/[\r\n]+/g, ' ');
}

/**
 * Insert `![alt](url)` as its own line at `pos` (default: the caret), leaving
 * the caret after the inserted image.
 *
 * Dispatched as a single `input` transaction so `noteSync` records it as one
 * undo unit — an image insert is undone in one step, not character by
 * character. The URL is written verbatim: it comes from our own upload
 * endpoint, and percent-encoding it here would corrupt keys that already
 * contain escapes.
 */
export function insertImage(
  view: EditorView,
  url: string,
  alt = '',
  pos?: number,
): void {
  const { state } = view;
  const at = Math.min(Math.max(0, pos ?? state.selection.main.head), state.doc.length);
  const line = state.doc.lineAt(at);
  // Own line: break out of the current one unless we are already at its start,
  // and always end the line so following text is not swallowed into the image.
  const prefix = at === line.from ? '' : '\n';
  const insert = `${prefix}![${escapeAlt(alt)}](${url})\n`;

  view.dispatch(
    state.update({
      changes: { from: at, insert },
      selection: EditorSelection.cursor(at + insert.length),
      userEvent: 'input',
      scrollIntoView: true,
    }),
  );
}

/**
 * Insert a `<details>` / `<summary>` foldout skeleton at the cursor, leaving
 * the caret between `<summary>` and `</summary>` so the label can be typed
 * straight away. Deliberately not a toggle: foldouts nest, so every press
 * inserts another one.
 *
 * The tags are written flush left. Indenting them (as the issue's snippet
 * shows) would put four spaces in front of `<summary>`, and markdown-it's
 * indented-code rule runs before the disclosure rule — the summary would
 * render as a code block instead of a foldout.
 */
export function insertFoldout(view: EditorView): void {
  const { state } = view;
  const pos = state.selection.main.head;
  const line = state.doc.lineAt(pos);
  const prefix = pos === line.from ? '' : '\n';
  const head = '<details>\n<summary>';
  // Blank line before `</details>`: the folded body is ordinary markdown, and
  // a block needs to start on its own line to parse as one.
  const insert = `${prefix}${head}</summary>\n\n</details>\n`;

  view.dispatch(
    state.update({
      changes: { from: pos, insert },
      selection: EditorSelection.cursor(pos + prefix.length + head.length),
      userEvent: 'input',
      scrollIntoView: true,
    }),
  );
  view.focus();
}

/**
 * Fence the selection as a code block on its own line(s), or open an empty
 * fence when nothing is selected. The selection lands on the fenced content so
 * it stays highlighted (or, when empty, the caret sits inside the block).
 */
export function insertCodeBlock(view: EditorView): void {
  const { state } = view;
  const { from, to } = state.selection.main;
  const selected = state.sliceDoc(from, to);
  const line = state.doc.lineAt(from);
  const prefix = from === line.from ? '' : '\n';
  const fence = '```';
  const insert = `${prefix}${fence}\n${selected}\n${fence}\n`;
  const contentFrom = from + prefix.length + fence.length + 1;

  view.dispatch(
    state.update({
      changes: { from, to, insert },
      selection: EditorSelection.range(
        contentFrom,
        contentFrom + selected.length,
      ),
      userEvent: 'input',
      scrollIntoView: true,
    }),
  );
  view.focus();
}

const QUOTE_RE = /^\s*>\s?/;

/**
 * Prefix every line the selection touches with `> `, or strip the marker when
 * all of them already carry one. Dispatched as a single transaction so the
 * whole block quotes and unquotes in one undo step.
 */
export function toggleQuote(view: EditorView): void {
  const { state } = view;
  const { from, to } = state.selection.main;
  const first = state.doc.lineAt(from).number;
  const last = state.doc.lineAt(to).number;

  const lines = [];
  for (let n = first; n <= last; n++) lines.push(state.doc.line(n));
  const quoted = lines.every((l) => QUOTE_RE.test(l.text));

  const changes = lines.map((l) => {
    if (!quoted) return { from: l.from, insert: '> ' };
    const marker = QUOTE_RE.exec(l.text)![0];
    return { from: l.from, to: l.from + marker.length, insert: '' };
  });

  // Map the selection forward (assoc 1) rather than letting it map by default:
  // a caret sitting exactly at a line start would otherwise stay *before* the
  // `> ` just inserted there, so the next keystroke would land ahead of the
  // marker instead of inside the quote.
  const changeSet = state.changes(changes);
  view.dispatch(
    state.update({
      changes: changeSet,
      selection: state.selection.map(changeSet, 1),
      userEvent: quoted ? 'delete' : 'input',
      scrollIntoView: true,
    }),
  );
  view.focus();
}

/**
 * Insert a GFM table skeleton of `rows` × `cols` (the first row is the header,
 * so `rows` counts the header row) on its own line(s). Cells are empty.
 */
export function insertTable(
  view: EditorView,
  rows: number,
  cols: number,
): void {
  const c = Math.max(1, Math.floor(cols));
  const r = Math.max(1, Math.floor(rows));
  const { state } = view;
  const pos = state.selection.main.head;
  const line = state.doc.lineAt(pos);
  const prefix = pos === line.from ? '' : '\n';

  const rowLine = `| ${Array(c).fill('   ').join(' | ')} |`;
  const sepLine = `| ${Array(c).fill('---').join(' | ')} |`;
  const lines = [rowLine, sepLine];
  for (let i = 1; i < r; i++) lines.push(rowLine);
  const table = `${prefix}${lines.join('\n')}\n`;

  const cursor = pos + prefix.length + 2; // just inside the first header cell
  view.dispatch(
    state.update({
      changes: { from: pos, insert: table },
      selection: EditorSelection.cursor(cursor),
      userEvent: 'input',
      scrollIntoView: true,
    }),
  );
  view.focus();
}

/**
 * Set every line the selection touches to heading `level` (1–6), or back to a
 * plain paragraph line with 0. A *set*, not a toggle — like a word
 * processor's style picker and its Mod-Alt-<n> shortcuts, applying Heading 2
 * to a Heading 2 leaves it a Heading 2. One transaction, so it undoes in one
 * step.
 */
export function setHeading(view: EditorView, level: NoteHeadingLevel): void {
  const { state } = view;
  const { from, to } = state.selection.main;
  const first = state.doc.lineAt(from).number;
  const last = state.doc.lineAt(to).number;
  const marker = level > 0 ? `${'#'.repeat(level)} ` : '';
  // CodeMirror parses lazily, around the viewport, so a long selection can
  // reach past the parsed tree. Parse up to its end (bounded, like every
  // other on-demand parse in the editor); whatever is still unparsed is left
  // alone below, since unparsed text cannot be told apart from code.
  const lastTo = state.doc.line(last).to;
  const tree = ensureSyntaxTree(state, lastTo, 100) ?? syntaxTree(state);
  // Without a language (a bare EditorView) there is no tree to wait for.
  const parsedTo = state.facet(language) ? tree.length : state.doc.length;

  const changes = [];
  for (let n = first; n <= last; n++) {
    const line = state.doc.line(n);
    // The pattern's every part is optional, so it always matches.
    const m = HEADING_PREFIX_RE.exec(line.text)!;
    const container = m[1];
    const current = m[2] ?? '';
    if (current === marker) continue;
    // Code is not prose: a selection that crosses a fence restyles the text
    // around it and leaves the code exactly as it was.
    if (line.from > parsedTo) continue;
    if (inCode(tree, line.from)) continue;
    // A blank line in a multi-line selection is left blank rather than turned
    // into an empty heading.
    if (first !== last && line.text.trim() === '') continue;
    changes.push({
      from: line.from + container.length,
      to: line.from + container.length + current.length,
      insert: marker,
    });
  }
  if (changes.length === 0) {
    view.focus();
    return;
  }

  const changeSet = state.changes(changes);
  view.dispatch(
    state.update({
      changes: changeSet,
      // Forward-mapped for the same reason as `toggleQuote`: a caret at the
      // start of an empty line must land after the inserted `## `.
      selection: state.selection.map(changeSet, 1),
      userEvent: level > 0 ? 'input' : 'delete',
      scrollIntoView: true,
    }),
  );
  view.focus();
}
