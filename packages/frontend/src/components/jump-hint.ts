/**
 * Where a click on a peer's header avatar takes you.
 *
 * - A string is a literal place shown as is: a cell reference such as `B2`.
 * - `{ kind: "view" }` follows the peer's view (board).
 * - `{ kind: "cursor" }` jumps to the peer's cursor (board, docs, notes).
 *
 * The named kinds are ids, not words, so the message table can build a whole
 * sentence per language around them instead of splicing in an English
 * fragment ("alice, jump to their view").
 */
export type JumpHint = string | { kind: "view" } | { kind: "cursor" };
