/**
 * Ranged edits on a note's Yorkie `Text`, for the granular `/api/v1` edit
 * routes (docs/design/remote-mcp.md). Unlike `writeNoteRoot`, which rewrites
 * the whole string, these edit only the ranges they change, so text a
 * collaborator types elsewhere in the note survives.
 *
 * Caller must invoke these inside `doc.update(root => …)`.
 */
import { Text } from '@yorkie-js/sdk';
import type { NoteYorkieRoot } from './note-content';
import { TooManyReplacementsError } from './docs-tree-edit';

function liveText(root: NoteYorkieRoot): Text | undefined {
  const text = root.content;
  // Same guard as `readNoteRoot`: only a real Yorkie `Text` carries `edit`.
  return text && typeof text.edit === 'function' ? text : undefined;
}

/**
 * Replace occurrences of `find` (first only unless `all`). More than
 * `maxReplacements` matches throws before anything is changed. Returns the
 * number of replacements made.
 */
export function replaceNoteText(
  root: NoteYorkieRoot,
  find: string,
  replace: string,
  opts: { all: boolean; maxReplacements: number },
): number {
  const text = liveText(root);
  if (!text || find.length === 0) return 0;
  const content = text.toString();
  const wanted = opts.all ? opts.maxReplacements + 1 : 1;
  const starts: number[] = [];
  let from = 0;
  while (starts.length < wanted) {
    const at = content.indexOf(find, from);
    if (at === -1) break;
    starts.push(at);
    from = at + find.length;
  }
  if (starts.length > opts.maxReplacements) {
    throw new TooManyReplacementsError(opts.maxReplacements);
  }
  // Right to left, so earlier offsets stay valid.
  for (let i = starts.length - 1; i >= 0; i--) {
    text.edit(starts[i], starts[i] + find.length, replace);
  }
  return starts.length;
}

/**
 * Append `markdown` at the end of the note, first adding a newline when the
 * note is non-empty and does not already end with one. Creates the `Text`
 * when the note has never been opened. Returns the note's new length.
 */
export function appendNoteText(root: NoteYorkieRoot, markdown: string): number {
  let text = liveText(root);
  if (!text) {
    root.content = new Text();
    text = root.content;
  }
  const length = text.length;
  const needsBreak = length > 0 && !text.toString().endsWith('\n');
  const insert = needsBreak ? `\n${markdown}` : markdown;
  if (insert.length > 0) text.edit(length, length, insert);
  return length + insert.length;
}
