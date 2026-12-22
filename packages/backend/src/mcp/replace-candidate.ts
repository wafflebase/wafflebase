/**
 * The document text a failed `docs_replace_text` find was most likely meant
 * to hit, so the error can quote it for an exact retry.
 *
 * replace-text matches plain text exactly, inside one block. Models usually
 * miss because they copy from `read_document`'s Markdown (`**bold**`, table
 * pipes, list markers) or because whitespace differs. So: first look for the
 * find with that markup stripped, ignoring case and whitespace runs, and
 * quote the block's own text for the span; failing that, name the block that
 * shares the most words with the find.
 */
import { seg, type V1Client } from './v1-client';

export interface TextBlock {
  id: string;
  text: string;
}

export interface ReplaceCandidate {
  blockId: string;
  /** Exact document text: a ready-to-use find, or an excerpt to look in. */
  snippet: string;
  /** The snippet is the find's own span, not just the closest block. */
  exact: boolean;
}

const EXCERPT_CHARS = 160;

/** The find as plain text: Markdown inline/structure markup removed. */
export function stripMarkdown(find: string): string {
  return find
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+]|\d+[.)])[ \t]+/gm, '')
    .replace(/\*\*|__|~~|`|\*/g, '')
    .replace(/\|/g, ' ')
    .trim();
}

/** Lowercased text with whitespace runs folded, plus each char's source index. */
function fold(text: string): { folded: string; index: number[] } {
  let folded = '';
  const index: number[] = [];
  let prevSpace = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      if (prevSpace) continue;
      prevSpace = true;
      folded += ' ';
    } else {
      prevSpace = false;
      folded += ch.toLowerCase();
    }
    index.push(i);
  }
  return { folded, index };
}

const words = (text: string) =>
  text.toLowerCase().match(/[\p{L}\p{N}%]+/gu) ?? [];

function excerpt(text: string, around: number, span: number): string {
  if (text.length <= EXCERPT_CHARS) return text;
  const start = Math.max(0, around - Math.floor((EXCERPT_CHARS - span) / 2));
  const end = Math.min(text.length, start + EXCERPT_CHARS);
  return (
    (start > 0 ? '…' : '') +
    text.slice(start, end) +
    (end < text.length ? '…' : '')
  );
}

export function findReplaceCandidate(
  blocks: TextBlock[],
  find: string,
): ReplaceCandidate | undefined {
  const needle = fold(stripMarkdown(find)).folded.trim();
  if (needle) {
    for (const block of blocks) {
      const { folded, index } = fold(block.text);
      const at = folded.indexOf(needle);
      if (at < 0) continue;
      const start = index[at];
      const end = index[at + needle.length - 1] + 1;
      return {
        blockId: block.id,
        snippet: block.text.slice(start, end),
        exact: true,
      };
    }
  }

  const wanted = new Set(words(stripMarkdown(find)));
  if (wanted.size === 0) return undefined;
  let best: { block: TextBlock; score: number } | undefined;
  for (const block of blocks) {
    const score = new Set(words(block.text).filter((w) => wanted.has(w))).size;
    if (score > 0 && (!best || score > best.score)) best = { block, score };
  }
  if (!best) return undefined;
  const lower = best.block.text.toLowerCase();
  const first = Math.max(
    0,
    Math.min(...[...wanted].map((w) => lower.indexOf(w)).filter((i) => i >= 0)),
  );
  return {
    blockId: best.block.id,
    snippet: excerpt(best.block.text, first, find.length),
    exact: false,
  };
}

const NO_MATCH_HINT =
  'find must match the document text exactly (case and spaces) within one ' +
  'paragraph or table cell. Markdown markup such as **, _, `, | table ' +
  'pipes, # headings and list markers is not part of the text; copy the ' +
  'words from docs_list_blocks.';

/** The error text for a replace-text call that matched nothing. */
export async function noMatchMessage(
  v1: V1Client,
  documentId: string,
  find: string,
): Promise<string> {
  let candidate: ReplaceCandidate | undefined;
  try {
    const res = await v1.get<{ blocks?: TextBlock[] }>(
      `documents/${seg(documentId)}/content/blocks`,
    );
    candidate = findReplaceCandidate(res?.blocks ?? [], find);
  } catch {
    // The hint below still applies; the candidate is a bonus.
  }
  const head = 'Nothing changed: find matched no text in the document.';
  if (!candidate) return `${head} ${NO_MATCH_HINT}`;
  const quoted = JSON.stringify(candidate.snippet);
  const where = candidate.exact
    ? `Closest match, in block ${candidate.blockId}: ${quoted}. Retry with exactly that text as find.`
    : `Closest text, in block ${candidate.blockId}: ${quoted}.`;
  return `${head} ${where} ${NO_MATCH_HINT}`;
}
