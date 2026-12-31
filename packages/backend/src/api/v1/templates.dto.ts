import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';
import {
  TEMPLATE_LOCALES,
  TEMPLATE_SCOPES,
  TEMPLATE_SORTS,
  type TemplateLocale,
  type TemplateScope,
  type TemplateSort,
} from '../../template/template.dto';
import { BROWSE_CATEGORY_VALUES } from '../../template/template-taxonomy';

/**
 * `GET /api/v1/workspaces/:workspaceId/templates`. The web `BrowseTemplatesDto`
 * minus `workspaceId`: on this surface the workspace is the route's, which
 * `WorkspaceScopeGuard` has already checked, so a query override is refused
 * (`forbidNonWhitelisted`) rather than honored.
 */
export class ApiV1BrowseTemplatesDto {
  /** `workspace` (default): this workspace's gallery; `public`: the public one. */
  @IsOptional()
  @IsIn(TEMPLATE_SCOPES)
  scope?: TemplateScope;

  /** Document type facet — `sheet`, `doc`, `slides`, … */
  @IsOptional()
  @IsString()
  @Length(1, 20)
  type?: string;

  @IsOptional()
  @IsIn(BROWSE_CATEGORY_VALUES)
  category?: string;

  /** Only templates written in this language. Omitted = every one. */
  @IsOptional()
  @IsIn(TEMPLATE_LOCALES)
  locale?: TemplateLocale;

  /** Free text over title and description. */
  @IsOptional()
  @IsString()
  @Length(1, 200)
  q?: string;

  @IsOptional()
  @IsIn(TEMPLATE_SORTS)
  sort?: TemplateSort;

  /** The id of the last row of the previous page (`nextCursor`). */
  @IsOptional()
  @IsUUID()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

/**
 * `POST /api/v1/workspaces/:workspaceId/templates/:templateId/use`. The
 * destination workspace is the route's; only the folder is chosen here.
 */
export class ApiV1UseTemplateDto {
  /** Omitted = the workspace root. */
  @IsOptional()
  @IsUUID()
  folderId?: string;
}
