import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsNotEmpty,
  IsString,
  MaxLength,
} from 'class-validator';

/** The most links one bulk revoke may name; the Sharing tab lists 100. */
export const MAX_BULK_REVOKE = 100;

/** Link ids are UUIDs (36 chars); the cap keeps a request's IN-list small. */
const MAX_LINK_ID_LENGTH = 64;

/** `POST /workspaces/:workspaceId/share-links/revoke`. */
export class RevokeShareLinksDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_BULK_REVOKE)
  @ArrayUnique()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(MAX_LINK_ID_LENGTH, { each: true })
  ids!: string[];
}
