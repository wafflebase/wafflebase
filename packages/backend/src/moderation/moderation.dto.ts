import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsPositive,
  IsString,
  Length,
} from 'class-validator';
import {
  CONTENT_REPORT_OUTCOMES,
  CONTENT_REPORT_REASONS,
  CONTENT_REPORT_STATUSES,
  CONTENT_REPORT_TARGETS,
  ContentReportOutcome,
  ContentReportReason,
  ContentReportStatus,
  ContentReportTarget,
  MAX_REPORT_NOTE,
  MAX_REPORT_SNAPSHOT,
} from './moderation.constants';

/**
 * A report of a chat message or a comment. The last five fields are for a
 * comment only: it lives in the document's CRDT, so the client names where
 * it is and what it said. A chat message is looked up by id instead, and
 * those fields are ignored for it.
 */
export class ReportContentDto {
  @IsIn(CONTENT_REPORT_TARGETS)
  targetType: ContentReportTarget;

  @IsString()
  @Length(1, 200)
  targetId: string;

  @IsIn(CONTENT_REPORT_REASONS)
  reason: ContentReportReason;

  @IsOptional()
  @IsString()
  @Length(0, MAX_REPORT_NOTE)
  note?: string;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  documentId?: string;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  threadId?: string;

  @IsOptional()
  @IsString()
  @Length(1, MAX_REPORT_SNAPSHOT)
  snapshot?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  authorId?: number;

  /**
   * Comment only: the share link the reporter is reading the document
   * through, when they are not a member of its workspace.
   */
  @IsOptional()
  @IsString()
  @Length(1, 200)
  shareToken?: string;
}

export class ListReportsQueryDto {
  @IsOptional()
  @IsIn(CONTENT_REPORT_STATUSES)
  status?: ContentReportStatus;
}

export class ResolveContentReportDto {
  @IsIn(CONTENT_REPORT_OUTCOMES)
  outcome: ContentReportOutcome;

  @IsOptional()
  @IsString()
  @Length(0, MAX_REPORT_NOTE)
  note?: string;

  /** Chat messages only: soft-delete the reported message as well. */
  @IsOptional()
  @IsBoolean()
  removeContent?: boolean;
}

/** One row of the moderators' queue. */
export interface ContentReportView {
  id: string;
  targetType: ContentReportTarget;
  targetId: string;
  workspace: { id: string; name: string };
  channelId: string | null;
  documentId: string | null;
  threadId: string | null;
  reason: string;
  note: string | null;
  snapshot: string;
  status: string;
  reporter: { id: number; username: string } | null;
  targetAuthor: { id: number; username: string } | null;
  createdAt: string;
  resolvedAt: string | null;
}
