import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * `POST /api/v1/workspaces/:wid/documents/:id/revisions`. A class so the
 * global pipe's `forbidNonWhitelisted` sees it (see `documents.dto.ts`).
 */
export class ApiV1CreateRevisionDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  label?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;
}
