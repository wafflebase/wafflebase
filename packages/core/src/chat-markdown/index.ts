/**
 * Chat markdown (`docs/design/chat-markdown.md`): Slack-style typed
 * formatting projected from a plain-text chat body at display time.
 *
 * The body is never stored differently. The frontend renders the AST from
 * `parseChatMarkdown`; the backend reads mentions and document links through
 * the same parser (`chatMentionIds`, `chatLinks`, `maskChatCode`), so the
 * server and the screen agree on what is code — nothing inside code is a
 * mention, a card, a notification or an agent task — and on where a link
 * starts. Surfaces that cannot render use `chatPlainText`.
 */

import { lineHasOpenTick, parseBody, parseWithCode } from './parse';
import type { Block, Inline, ListBlock } from './parse';

export type { Block, Inline, ListBlock, ListItem } from './parse';
export type { BodySegment, MentionRef } from './mentions';
export {
  extractMentionedUserIds,
  mentionBodyToPlainText,
  parseMentionBody,
  serializeMention,
} from './mentions';

/** Parse a chat body into blocks. Never throws; linear in the body length. */
export function parseChatMarkdown(body: string): Block[] {
  return parseBody(body);
}

function inlineText(inlines: Inline[]): string {
  let out = '';
  for (const node of inlines) {
    switch (node.t) {
      case 'text':
      case 'code':
        out += node.v;
        break;
      case 'mention':
        out += `@${node.username}`;
        break;
      case 'link':
        out += node.url;
        break;
      case 'named':
        out += node.label;
        break;
      case 'emoji':
        out += `:${node.name}:`;
        break;
      default:
        out += inlineText(node.c);
    }
  }
  return out;
}

function listText(list: ListBlock, depth: number): string {
  return list.items
    .map((item, k) => {
      const marker = list.ordered ? `${list.start + k}. ` : '• ';
      const line = `${'  '.repeat(depth)}${marker}${inlineText(item.c)}`;
      return item.children
        ? `${line}\n${listText(item.children, depth + 1)}`
        : line;
    })
    .join('\n');
}

/** The plain text of parsed blocks: what `chatPlainText` returns. */
export function blocksPlainText(blocks: Block[]): string {
  return blocks
    .map((block) => {
      switch (block.t) {
        case 'fence':
          return block.v;
        case 'list':
          return listText(block, 0);
        default:
          return inlineText(block.c);
      }
    })
    .join('\n');
}

/**
 * One drawn emoji: a flag (a regional-indicator pair), a keycap, or an
 * emoji-presentation character (or a text-default one forced by U+FE0F)
 * with its skin tone, tags and ZWJ-joined parts. Data-free, so the log
 * needs no emoji dataset to size a body.
 */
const EMOJI_SEQUENCE =
  '(?:\\p{Regional_Indicator}{2}|[#*0-9]\\uFE0F?\\u20E3|' +
  '(?:\\p{Emoji_Presentation}|\\p{Extended_Pictographic}\\uFE0F)' +
  '(?:\\p{Emoji_Modifier}|\\uFE0F|[\\u{E0020}-\\u{E007F}])*' +
  '(?:\\u200D(?:\\p{Emoji_Presentation}|\\p{Extended_Pictographic})' +
  '(?:\\p{Emoji_Modifier}|\\uFE0F)*)*)';
const EMOJI_ONLY = new RegExp(`^(?:\\s*${EMOJI_SEQUENCE}){1,3}\\s*$`, 'u');
const EMOJI_ONE = new RegExp(EMOJI_SEQUENCE, 'gu');

/**
 * How many emoji a body is when it is one to three emoji and nothing else —
 * plain text in one paragraph, no code or formatting — and 0 otherwise.
 * The log draws such a body large ("jumbomoji"), as Slack does.
 *
 * A `:name:` atom counts when `isKnownCustom` accepts its name (the
 * workspace has that custom emoji); without the predicate, or for a name it
 * rejects, the atom is text and the body is not jumbo.
 */
export function jumbomojiCount(
  blocks: Block[],
  isKnownCustom?: (name: string) => boolean,
): number {
  if (blocks.length !== 1 || blocks[0].t !== 'para') return 0;
  const inlines = blocks[0].c;
  if (inlines.length === 0) return 0;
  let custom = 0;
  let text = '';
  for (const node of inlines) {
    if (node.t === 'text') {
      text += node.v;
    } else if (node.t === 'emoji' && isKnownCustom?.(node.name)) {
      custom += 1;
      text += ' ';
    } else {
      return 0;
    }
  }
  let unicode = 0;
  if (text.trim() !== '') {
    if (!EMOJI_ONLY.test(text)) return 0;
    unicode = text.match(EMOJI_ONE)?.length ?? 0;
  }
  const total = custom + unicode;
  return total >= 1 && total <= 3 ? total : 0;
}

/**
 * Bell previews, screen-reader announcements, the phone actions sheet:
 * markers and escape backslashes gone, code kept without backticks,
 * mentions as `@name`, named links as their label, list items as `• ` /
 * `1. `, quotes without `>`.
 */
export function chatPlainText(body: string): string {
  return blocksPlainText(parseBody(body));
}

function collectLinks(
  inlines: Inline[],
  out: Array<{ start: number; url: string }>,
): void {
  for (const node of inlines) {
    if (node.t === 'link' || node.t === 'named') {
      out.push({ start: node.start, url: node.url });
    } else if (node.t === 'strong' || node.t === 'em' || node.t === 'strike') {
      collectLinks(node.c, out);
    }
  }
}

function walkInlines(blocks: Block[], visit: (inlines: Inline[]) => void) {
  const walkList = (list: ListBlock) => {
    for (const item of list.items) {
      visit(item.c);
      if (item.children) walkList(item.children);
    }
  };
  for (const block of blocks) {
    if (block.t === 'list') walkList(block);
    else if (block.t !== 'fence') visit(block.c);
  }
}

/**
 * The links in parsed blocks, in body order — bare links and named links'
 * urls — none from inside code. `start` is the url's body offset.
 */
export function blocksLinks(
  blocks: Block[],
): Array<{ start: number; url: string }> {
  const out: Array<{ start: number; url: string }> = [];
  walkInlines(blocks, (inlines) => collectLinks(inlines, out));
  return out;
}

/** Links outside code, in body order — what may become a card. */
export function chatLinks(body: string): Array<{ start: number; url: string }> {
  return blocksLinks(parseBody(body));
}

function collectMentions(inlines: Inline[], out: string[]): void {
  for (const node of inlines) {
    if (node.t === 'mention') {
      if (!out.includes(node.userId)) out.push(node.userId);
    } else if (node.t === 'strong' || node.t === 'em' || node.t === 'strike') {
      collectMentions(node.c, out);
    }
  }
}

/**
 * The ids of the mention tokens outside code, first-seen order, de-duplicated:
 * who a chat body notifies. A token inside a code span or block is text.
 */
export function chatMentionIds(body: string): string[] {
  const out: string[] = [];
  walkInlines(parseBody(body), (inlines) => collectMentions(inlines, out));
  return out;
}

/**
 * The body ranges, `[start, end)` in body order, that are code: each code
 * span with its backticks, each fence from its opening line to its closing
 * one (or the end of an unclosed body).
 */
export function chatCodeRanges(body: string): Array<[number, number]> {
  return parseWithCode(body).code.sort((a, b) => a[0] - b[0]);
}

/**
 * The body with code blanked to spaces (newlines kept), same length: a
 * regex over it never finds a mention or link inside code.
 */
export function maskChatCode(body: string): string {
  const ranges = chatCodeRanges(body);
  if (ranges.length === 0) return body;
  let out = '';
  let last = 0;
  for (const [start, end] of ranges) {
    out += body.slice(last, start);
    out += body.slice(start, end).replace(/[^\n]/g, ' ');
    last = end;
  }
  return out + body.slice(last);
}

/**
 * Whether the caret sits inside a code fence that is open up to it: Enter
 * there is a newline, not Send. Read from the text before the caret, so a
 * caret inside a closed fence counts too, and one after its closer does not.
 */
export function caretInOpenFence(body: string, caret: number): boolean {
  const blocks = parseBody(body.slice(0, caret));
  const last = blocks[blocks.length - 1];
  return last?.t === 'fence' && !last.closed;
}

/**
 * Whether the caret sits in code — an open fence, or a code span on its line
 * that is open up to the caret — where autocomplete (`@`, `:`) stays quiet.
 */
export function caretInCode(body: string, caret: number): boolean {
  const before = body.slice(0, caret);
  const blocks = parseBody(before);
  const last = blocks[blocks.length - 1];
  if (last?.t === 'fence') return !last.closed;
  return lineHasOpenTick(before.slice(before.lastIndexOf('\n') + 1));
}
