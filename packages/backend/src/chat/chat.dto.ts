import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

/** The longest message body, after trimming. */
export const MAX_BODY_LENGTH = 4_000;
const MAX_TOPIC_LENGTH = 250;

/**
 * `POST …/chat/channels`: create a public or private channel, or open a DM.
 * A DM is a channel too, so one route covers both; `name` belongs to the
 * first two and `userIds` to the third.
 *
 * Array and string caps here are generous relative to the service's own
 * rules (2–8 DM members, the channel-name pattern) so a bad request gets the
 * service's specific 400 rather than a generic one.
 */
export class CreateChannelDto {
  @IsIn(['public', 'private', 'dm'], {
    message: 'kind must be one of: public, private, dm',
  })
  kind!: 'public' | 'private' | 'dm';

  @ValidateIf((dto: CreateChannelDto) => dto.kind !== 'dm')
  @IsString()
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_TOPIC_LENGTH)
  topic?: string;

  @ValidateIf((dto: CreateChannelDto) => dto.kind === 'dm')
  @IsArray()
  @ArrayMaxSize(50)
  @IsInt({ each: true })
  userIds?: number[];
}

export class UpdateChannelDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  /** An empty string clears the topic. */
  @IsOptional()
  @IsString()
  @MaxLength(MAX_TOPIC_LENGTH)
  topic?: string;

  @IsOptional()
  @IsBoolean()
  archived?: boolean;
}

/** `POST …/channels/:channelId/members`: no `userIds` (or empty) = join. */
export class AddMembersDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsInt({ each: true })
  userIds?: number[];
}

/**
 * The body is length-checked again after trimming in the service; this cap
 * only bounds what the validator has to read.
 */
export class PostMessageDto {
  @IsString()
  @MaxLength(MAX_BODY_LENGTH * 2)
  body!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  threadRootId?: string;

  @IsOptional()
  @IsBoolean()
  alsoInChannel?: boolean;

  /**
   * The sender's own id for this send (a UUID from current clients), reused
   * on every retry so the server can return the message instead of posting
   * it twice. Any short token is accepted, since a send restored after a
   * reload may carry one minted by an older client.
   */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/, {
    message: 'clientId must be 1–64 letters, digits, "-" or "_"',
  })
  clientId?: string;
}

export class EditMessageDto {
  @IsString()
  @MaxLength(MAX_BODY_LENGTH * 2)
  body!: string;
}

/** `DELETE …/messages/:mid/unfurls?url=`: the link whose preview goes. */
export class DismissUnfurlQueryDto {
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_BODY_LENGTH)
  url!: string;
}

/**
 * Paging cursors are `seq` values. Query strings arrive as text, and the
 * global pipe runs without implicit conversion, so each number is converted
 * explicitly before it is validated.
 */
export class ListMessagesQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  before?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  after?: number;

  /** A thread root's id: return that thread (root first) instead. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  thread?: string;
}

/**
 * `GET …/channels/:cid/context`: a window of the channel (or of one thread)
 * around exactly one anchor — a message, a `seq`, or an instant. Which one
 * is given is checked by the service (`exactlyOneAnchor`), so none or two is
 * the same `400` whatever the pipe makes of the rest.
 */
export class ContextQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  message?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  around?: number;

  /** An ISO 8601 instant; jump to date sends the reader's local midnight. */
  @IsOptional()
  @IsISO8601({ strict: true })
  at?: string;

  /** A thread root's id: the window is that thread, root first. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  thread?: string;

  /** Total rows, the anchor included. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

/**
 * `@IsInt` is `Number.isInteger`, which takes `1e20`; past the safe range
 * `BigInt(seq)` overflows the `bigint` column and Postgres answers a 500.
 */
export class MarkReadDto {
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  seq!: number;
}

/** `GET …/channels/:cid/files`. `before` is the previous page's `cursor`. */
export class ListFilesQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  before?: string;
}

/**
 * `GET …/chat/search`. `q` is trimmed and length-checked again by the
 * service; `before` is the previous page's `cursor`.
 */
export class SearchQueryDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  q!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  before?: string;
}
