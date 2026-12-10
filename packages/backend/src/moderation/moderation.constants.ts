import { parseReviewerIds } from '../template/template-review';

/**
 * The vocabulary of a content report (docs/design/report-and-block.md). A
 * closed list of reasons, as the template gallery's, because the reason routes
 * a moderator's attention and is the only part of a report an owner's bell
 * shows.
 */
export const CONTENT_REPORT_REASONS = [
  'spam',
  'harassment',
  'hate',
  'sexual',
  'violence',
  'other',
] as const;
export type ContentReportReason = (typeof CONTENT_REPORT_REASONS)[number];

/** What a bell preview calls each reason. Never the reported text. */
export const CONTENT_REPORT_REASON_LABELS: Record<ContentReportReason, string> =
  {
    spam: 'Spam',
    harassment: 'Harassment or bullying',
    hate: 'Hate speech',
    sexual: 'Sexual content',
    violence: 'Violence or threats',
    other: 'Something else',
  };

export const CONTENT_REPORT_TARGETS = ['chat_message', 'comment'] as const;
export type ContentReportTarget = (typeof CONTENT_REPORT_TARGETS)[number];

export const CONTENT_REPORT_STATUSES = [
  'open',
  'reviewed',
  'actioned',
] as const;
export type ContentReportStatus = (typeof CONTENT_REPORT_STATUSES)[number];

/** A moderator's decision: looked at and left (`reviewed`), or acted on. */
export const CONTENT_REPORT_OUTCOMES = ['reviewed', 'actioned'] as const;
export type ContentReportOutcome = (typeof CONTENT_REPORT_OUTCOMES)[number];

export const MAX_REPORT_NOTE = 1000;
/** A comment snapshot is reporter-supplied, so it is capped. */
export const MAX_REPORT_SNAPSHOT = 4000;
/** One page of the moderators' queue. */
export const REPORT_QUEUE_LIMIT = 100;

/**
 * Who works the content report queue: `WAFFLEBASE_MODERATOR_IDS`, or, when
 * that is unset, the template reviewers. The fallback exists because a
 * deployment that already names people to review public templates has
 * already named the people who answer for its content, and a report queue
 * nobody can open is the failure Guideline 1.2 is about. Set the variable to
 * separate the two roles. Parsed like the reviewer list: anything that is not
 * a positive integer is dropped, and empty means nobody.
 */
export function parseModeratorIds(
  moderators: string | undefined,
  templateReviewers: string | undefined,
): Set<number> {
  const raw =
    moderators !== undefined && moderators.trim() !== ''
      ? moderators
      : templateReviewers;
  return parseReviewerIds(raw);
}
