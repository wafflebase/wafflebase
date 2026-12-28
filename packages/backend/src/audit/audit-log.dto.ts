import { Type } from 'class-transformer';
import {
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const AUDIT_PAGE_SIZE = 50;
export const MAX_AUDIT_PAGE_SIZE = 200;
/** The most rows one CSV export holds: the newest that match. */
export const MAX_AUDIT_EXPORT_ROWS = 50_000;

export class AuditFilterDto {
  /**
   * An action (`share_link.created`) or a whole group (`share_link`). Not
   * limited to the names this server knows: rows of a retired one stay
   * findable.
   */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Matches(/^[a-z_]+(\.[a-z_]+)?$/)
  action?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  actorId?: number;

  /** Inclusive. */
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  /** Exclusive, so consecutive ranges neither overlap nor leave a gap. */
  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;
}

export class ListAuditLogDto extends AuditFilterDto {
  /** `nextCursor` of the page before. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_AUDIT_PAGE_SIZE)
  limit?: number;
}

export interface AuditEventView {
  id: string;
  createdAt: string;
  action: string;
  /** Null when no person acted. `name` is null once the account is deleted. */
  actor: { id: number; name: string | null; email: string | null } | null;
  /** How they were signed in; `name` is the API key's or the app's. */
  via: { type: string; name: string | null } | null;
  target: { type: string; id: string | null; name: string | null };
  /** Whose API key it is, by their name now; null when unknown or not a key. */
  ownerName: string | null;
  metadata: Record<string, unknown> | null;
}

export interface AuditLogPage {
  events: AuditEventView[];
  nextCursor: string | null;
}

/** Somebody the log names, for the filter; `name` null once deleted. */
export interface AuditActor {
  id: number;
  name: string | null;
  /** Names are not unique; the address tells two people apart. */
  email: string | null;
}
