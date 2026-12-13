import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { MAX_BODY_LENGTH } from '../chat/chat.dto';

/** `POST /auth/share-tokens`: the install's own id, from its Keychain. */
export class MintShareTokenDto {
  @IsUUID()
  deviceId!: string;
}

export const SHARE_TARGETS = ['channel', 'folder'] as const;
export type ShareTarget = (typeof SHARE_TARGETS)[number];

/**
 * The text fields of `POST /share/workspaces/:workspaceId/uploads`, a
 * multipart body (docs/design/ios-share-extension.md § API). The files ride
 * in `files`; which fields belong to which `target` is the service's rule,
 * since it answers with words a person can act on.
 */
export class ShareUploadDto {
  @IsIn(SHARE_TARGETS, { message: 'target must be one of: channel, folder' })
  target!: ShareTarget;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  channelId?: string;

  @IsOptional()
  @IsUUID()
  folderId?: string;

  /** Length-checked again after trimming, as `PostMessageDto.body` is. */
  @IsOptional()
  @IsString()
  @MaxLength(MAX_BODY_LENGTH * 2)
  text?: string;

  /** The message's idempotency key; the same rule as `PostMessageDto`. */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/, {
    message: 'clientId must be 1–64 letters, digits, "-" or "_"',
  })
  clientId?: string;
}
