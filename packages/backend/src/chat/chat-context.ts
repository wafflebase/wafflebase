import { BadRequestException } from '@nestjs/common';

/**
 * Pure pieces of `ChatMessageService.context` (`GET …/channels/:cid/context`,
 * docs/design/chat-message-links.md § Server query plan), kept apart so the
 * arithmetic is tested without a database.
 */

/** What the route accepts, after the DTO has validated each field. */
export interface ContextQuery {
  message?: string;
  around?: number;
  at?: string;
  thread?: string;
  limit?: number;
}

export type ContextAnchor =
  | { kind: 'message'; id: string }
  | { kind: 'around'; seq: number }
  | { kind: 'at'; at: Date };

/**
 * The one anchor a context read names, or a `400` for none, two or three, or
 * an `at` that is not an instant (the DTO checks the shape; this checks that
 * the date exists — `2026-02-30` is ISO-shaped).
 */
export function exactlyOneAnchor(query: ContextQuery): ContextAnchor {
  const given = [query.message, query.around, query.at].filter(
    (v) => v !== undefined,
  );
  if (given.length !== 1) {
    throw new BadRequestException(
      'Give exactly one of message, around or at',
    );
  }
  if (query.message !== undefined) return { kind: 'message', id: query.message };
  if (query.around !== undefined) return { kind: 'around', seq: query.around };
  const at = new Date(query.at!);
  if (Number.isNaN(at.getTime())) {
    throw new BadRequestException('at must be an ISO 8601 instant');
  }
  return { kind: 'at', at };
}

/**
 * How a window of `limit` rows is split around its anchor: `older` rows
 * before it and `newer` rows from it on, the anchor included — so an even
 * limit leans newer, which is the side a reader reads on to.
 */
export function splitLimit(limit: number): { older: number; newer: number } {
  const older = Math.floor((limit - 1) / 2);
  return { older, newer: limit - older };
}

/**
 * The window from the two range reads, each asked for one row more than it
 * keeps so the extra row answers `hasOlder` / `hasNewer` without a count.
 * `olderDesc` is newest-first (the read runs backwards from the anchor);
 * the result is ascending.
 */
export function assembleWindow<T>(
  olderDesc: T[],
  newerAsc: T[],
  split: { older: number; newer: number },
): { rows: T[]; hasOlder: boolean; hasNewer: boolean } {
  const older = olderDesc.slice(0, split.older).reverse();
  const newer = newerAsc.slice(0, split.newer);
  return {
    rows: [...older, ...newer],
    hasOlder: olderDesc.length > split.older,
    hasNewer: newerAsc.length > split.newer,
  };
}
