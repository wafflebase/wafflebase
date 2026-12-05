import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

/**
 * `GET /workspaces/:wid/documents/search` (docs/design/document-search.md).
 * `types` is a comma list of `DOCUMENT_TYPES`; the service rejects a
 * name outside it.
 */
export class SearchDocumentsDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  q!: string;

  @IsOptional()
  @IsUUID()
  folderId?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z]+(,[a-z]+)*$/)
  types?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
