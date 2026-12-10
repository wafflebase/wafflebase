/**
 * Mention encoding for comment bodies: `@[username](userId)` tokens stored
 * inline in the plain-string `Comment.body`.
 *
 * The grammar moved to `@wafflebase/core/chat-markdown`, where chat's
 * markdown parser reads the same token as an inline atom; it is re-exported
 * here unchanged so the sheets API (and its readers) keep one answer about
 * who a body mentions.
 *
 * Design: docs/design/comments-mentions.md, docs/design/chat-markdown.md
 */

export type { BodySegment, MentionRef } from '@wafflebase/core/chat-markdown';
export {
  serializeMention,
  parseMentionBody,
  mentionBodyToPlainText,
  extractMentionedUserIds,
} from '@wafflebase/core/chat-markdown';
