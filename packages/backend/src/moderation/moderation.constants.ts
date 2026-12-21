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
