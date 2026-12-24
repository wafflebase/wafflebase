import { mentionBodyToPlainText, parseMentionBody } from '@wafflebase/core/chat-markdown';
import { generateId, type Element, type Frame } from './element';
import type { Slide } from './presentation';
import { clampFraction, frameFractionToWorld, worldToFrameFraction } from './frame-fraction';
import { buildElementWorldLookup } from './group';

/**
 * Where a comment thread of a deck is pinned:
 *
 * - `elementId` set: on that element, at the fraction `(u, v)` of its frame, so
 *   the pin follows it. `(x, y)` is the pin's last known place on the slide,
 *   refreshed when the element is deleted, where it stays from then on.
 *   With `text`, on that part of the element's text.
 * - only `(x, y)`: at that point of the slide, in slide pixels.
 * - neither: on the slide as a whole.
 */
export type SlideCommentAnchor = {
  kind: 'slides';
  slideId: string;
  elementId?: string;
  u?: number;
  v?: number;
  x?: number;
  y?: number;
  text?: SlideTextRange;
};

/**
 * A part of an element's text ({@link elementPlainText}). It stands while the
 * text there still reads `quote`; after that the thread is on the element.
 */
export type SlideTextRange = { start: number; length: number; quote: string };

/** A longer range is not kept: the quote is the whole of it. */
export const MAX_TEXT_RANGE = 10_000;

/**
 * A comment and a thread in the shape every editor stores them in: the `Thread`
 * of `@wafflebase/sheets`, spelled out because the engine does not depend on
 * that package.
 */
export type SlideComment = {
  id: string;
  author: { userId: string; username: string; photo?: string };
  body: string;
  createdAt: number;
  editedAt?: number;
};

export type SlideCommentThread = {
  id: string;
  anchor: SlideCommentAnchor;
  comments: SlideComment[];
  resolved: boolean;
  resolvedAt?: number;
  resolvedBy?: SlideComment['author'];
  createdAt: number;
};

/** The largest `Date`; a time past it would make `toISOString` throw. */
const MAX_DATE_MS = 8.64e15;
/** A name is one line of a card. */
const MAX_AUTHOR_NAME = 200;

/**
 * The author of a comment that came from a file: a name and nothing else. The
 * id is not one a user can have, so it matches no account: nobody is notified
 * through it and nobody owns the comment.
 */
export function importedAuthor(name: unknown): SlideComment['author'] {
  const username = (typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '').slice(0, MAX_AUTHOR_NAME) || '?';
  return { userId: `import:${username}`, username };
}

/** Comment text with its mentions as plain names, whoever they pointed at. */
export function withoutMentions(body: string): string {
  const flat = mentionBodyToPlainText(body);
  // Taking a mention out can put the halves of another together.
  return parseMentionBody(flat).some((s) => s.type === 'mention') ? flat.replace(/@\[/g, '@ [') : flat;
}

const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const time = (v: unknown): number | undefined => {
  const n = num(v);
  return n !== undefined && Math.abs(n) <= MAX_DATE_MS ? Math.round(n) : undefined;
};

/**
 * An anchor out of a store or a request, or `undefined` for something else. A
 * number that is missing or not finite counts as absent.
 */
export function readSlideAnchor(raw: unknown): SlideCommentAnchor | undefined {
  const a = raw as Partial<Record<keyof SlideCommentAnchor, unknown>> | null | undefined;
  const slideId = str(a?.slideId);
  if (a?.kind !== 'slides' || !slideId) return undefined;
  const elementId = str(a.elementId);
  const [x, y, u, v] = [num(a.x), num(a.y), num(a.u), num(a.v)];
  const text = elementId ? readTextRange(a.text) : undefined;
  return {
    kind: 'slides',
    slideId,
    ...(elementId && { elementId, u: u ?? 0.5, v: v ?? 0.5 }),
    ...(x !== undefined && y !== undefined && { x, y }),
    ...(text && { text }),
  };
}

function readTextRange(raw: unknown): SlideTextRange | undefined {
  const r = raw as Partial<Record<keyof SlideTextRange, unknown>> | null | undefined;
  const start = num(r?.start);
  const quote = str(r?.quote);
  if (!quote || quote.length > MAX_TEXT_RANGE) return undefined;
  if (start === undefined || !Number.isInteger(start) || start < 0) return undefined;
  return { start, length: quote.length, quote };
}

/**
 * The text of an element in the positions a text range counts in, those of
 * Office: a return per paragraph end and a vertical tab per line break
 * ([MS-ODRAWXML] 2.29.3.23). `undefined` for an element without a text body.
 */
export function elementPlainText(el: Element): string | undefined {
  const body = el.type === 'text' ? el.data : el.type === 'shape' ? el.data.text : undefined;
  return body?.blocks
    .map((b) => b.inlines.map((i) => i.text).join('').replaceAll('\n', '\v'))
    .join('\r');
}

/** The part of `el` that `range` names, or `undefined` once the text there changed. */
export function liveTextRange(el: Element, range: SlideTextRange | undefined): SlideTextRange | undefined {
  if (!range) return undefined;
  const at = elementPlainText(el)?.slice(range.start, range.start + range.length);
  return at === range.quote ? range : undefined;
}

/**
 * Threads sent along with a deck, as comments from a file: whatever the sender
 * claims, the authors are names ({@link importedAuthor}) and mentions are text.
 * Entries that are no thread are left out.
 */
export function readImportedComments(raw: unknown, now: number = Date.now()): SlideCommentThread[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, SlideCommentThread>();
  for (const t of raw as Array<Partial<SlideCommentThread> | null>) {
    const given = str(t?.id);
    // It becomes a key of the shared document, which takes no dots.
    const id = given && !/^[\w-]{1,128}$/.test(given) ? generateId() : given;
    const anchor = readSlideAnchor(t?.anchor);
    if (!t || !id || !anchor || byId.has(id) || !Array.isArray(t.comments)) continue;
    const seen = new Set<string>();
    const comments = t.comments.flatMap((c: Partial<SlideComment> | null): SlideComment[] => {
      const commentId = str(c?.id);
      if (!c || !commentId || seen.has(commentId)) return [];
      if (typeof c.body !== 'string' || !c.body.trim()) return [];
      seen.add(commentId);
      const editedAt = time(c.editedAt);
      return [{
        id: commentId,
        author: importedAuthor(c.author?.username),
        body: withoutMentions(c.body),
        createdAt: time(c.createdAt) ?? now,
        ...(editedAt !== undefined && { editedAt }),
      }];
    });
    if (comments.length === 0) continue;
    byId.set(id, {
      id,
      anchor,
      comments,
      resolved: t.resolved === true,
      createdAt: time(t.createdAt) ?? comments[0].createdAt,
    });
  }
  return [...byId.values()];
}

/** The frame of every element of a slide in slide pixels, group members included. */
export function elementFrames(elements: readonly Element[]): ReadonlyMap<string, Frame> {
  return new Map([...buildElementWorldLookup(elements)].map(([id, el]) => [id, el.frame]));
}

/**
 * The anchor for a new thread: on the element `elementId` of `slide` at `point`
 * (its top-right corner without one), at `point` alone, or on the whole slide.
 * `undefined` when the slide has no such element.
 */
export function slideAnchorAt(
  slide: Pick<Slide, 'id' | 'elements'>,
  target: { elementId?: string; point?: { x: number; y: number } } = {},
): SlideCommentAnchor | undefined {
  const { elementId, point } = target;
  const base = { kind: 'slides' as const, slideId: slide.id };
  if (elementId === undefined) return point ? { ...base, x: point.x, y: point.y } : base;
  const frame = elementFrames(slide.elements).get(elementId);
  if (!frame) return undefined;
  const at = point ? worldToFrameFraction(frame, point) : { u: 1, v: 0 };
  const [u, v] = [clampFraction(at.u), clampFraction(at.v)];
  const { x, y } = frameFractionToWorld(frame, u, v);
  return { ...base, elementId, u, v, x, y };
}

/** Where a thread shows now. */
export interface ResolvedSlideAnchor<S = Slide> {
  /** Its slide, or `undefined` when the deck no longer has it. */
  slide?: S;
  /** The pin's point on the slide; `undefined` for the slide as a whole. */
  point?: { x: number; y: number };
  /** The slide or the element it was put on is gone. */
  orphan: boolean;
  /** The text it is on, while that is unchanged. */
  quote?: string;
}

/**
 * Resolve `anchor` against its slide. `lookup` is that slide's
 * {@link buildElementWorldLookup}, for a caller that resolves many.
 */
export function resolveSlideAnchor<S extends Pick<Slide, 'id' | 'elements'>>(
  anchor: SlideCommentAnchor,
  slides: readonly S[],
  lookup?: ReadonlyMap<string, Element>,
): ResolvedSlideAnchor<S> {
  const slide = slides.find((s) => s.id === anchor.slideId);
  if (!slide) return { orphan: true };
  const { x, y } = anchor;
  const stored = x !== undefined && y !== undefined ? { point: { x, y } } : {};
  if (anchor.elementId === undefined) return { slide, ...stored, orphan: false };
  const el = (lookup ?? buildElementWorldLookup(slide.elements)).get(anchor.elementId);
  if (!el) return { slide, ...stored, orphan: true };
  const quote = liveTextRange(el, anchor.text)?.quote;
  return {
    slide,
    point: frameFractionToWorld(el.frame, anchor.u ?? 0.5, anchor.v ?? 0.5),
    orphan: false,
    ...(quote && { quote }),
  };
}
