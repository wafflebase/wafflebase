import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';

/**
 * Bodies for the granular content edit routes (`docs-edit.controller.ts`).
 * Classes rather than inline types so the global `ValidationPipe`
 * (`whitelist`, `forbidNonWhitelisted`) sees them — see `documents.dto.ts`.
 */

/** Markdown accepted by one insert/append request (characters). */
export const MAX_EDIT_MARKDOWN_LENGTH = 200_000;
/** Longest search string for replace-text. */
export const MAX_FIND_LENGTH = 10_000;
/** Longest replacement string for replace-text. */
export const MAX_REPLACE_LENGTH = 100_000;
/** Block ids are short generated strings; this only bounds the input. */
const MAX_ID_LENGTH = 200;

export class ApiV1InsertDocsBlocksDto {
  @IsString()
  @Length(1, MAX_EDIT_MARKDOWN_LENGTH)
  markdown: string;

  @IsOptional()
  @IsString()
  @Length(1, MAX_ID_LENGTH)
  afterBlockId?: string;

  @IsOptional()
  @IsIn(['start', 'end'])
  position?: 'start' | 'end';

  /** Accepted for forward compatibility; docs have no tabs today. */
  @IsOptional()
  @IsString()
  @MaxLength(MAX_ID_LENGTH)
  tabId?: string;
}

export class ApiV1ReplaceTextDto {
  @IsString()
  @Length(1, MAX_FIND_LENGTH)
  find: string;

  @IsString()
  @MaxLength(MAX_REPLACE_LENGTH)
  replace: string;

  /** Replace every occurrence. Default: the first one only. */
  @IsOptional()
  @IsBoolean()
  all?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_ID_LENGTH)
  tabId?: string;
}

export class ApiV1AppendNoteDto {
  @IsString()
  @Length(1, MAX_EDIT_MARKDOWN_LENGTH)
  markdown: string;
}
