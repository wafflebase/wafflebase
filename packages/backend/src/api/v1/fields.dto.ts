import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

/** Most fields one request may name. */
export const MAX_FILL_FIELDS = 500;
/** Longest single answer, in characters. */
export const MAX_FIELD_VALUE_LENGTH = 10_000;
/** Most options or rows in one answer. */
export const MAX_FIELD_VALUE_ITEMS = 200;
const MAX_ID_LENGTH = 200;

/** `POST documents/:id/fields/fill` */
export class ApiV1FillFieldsDto {
  /**
   * Answers by field id: a string, a list of options, or a list of rows. The
   * controller checks the shape, so an error can name the field.
   */
  @IsObject()
  values: Record<string, unknown>;

  /** Ids of fields to set back to blank. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_FILL_FIELDS)
  @IsString({ each: true })
  @MaxLength(MAX_ID_LENGTH, { each: true })
  clear?: string[];

  /** Replace answers that are already there. */
  @IsOptional()
  @IsBoolean()
  overwrite?: boolean;

  /** Write an answer that does not fit at full size instead of refusing it. */
  @IsOptional()
  @IsBoolean()
  allowOverflow?: boolean;
}
