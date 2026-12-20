import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsNotEmpty,
  IsString,
} from 'class-validator';

/** The most links one bulk revoke may name; the Sharing tab lists 100. */
export const MAX_BULK_REVOKE = 100;

/** `POST /workspaces/:workspaceId/share-links/revoke`. */
export class RevokeShareLinksDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_BULK_REVOKE)
  @ArrayUnique()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  ids!: string[];
}
