import { IsString, MaxLength } from 'class-validator';
import { MAX_BODY_LENGTH } from '../../chat/chat.dto';

/**
 * `POST /api/v1/workspaces/:wid/chat/channels/:cid/messages`. A class so the
 * global pipe's `forbidNonWhitelisted` sees it (see `documents.dto.ts`). The
 * cap is the web post's (`PostMessageDto`): loose here so mention tokens,
 * which shrink when canonicalized, are measured by the service's own 400.
 */
export class ApiV1PostChatMessageDto {
  @IsString()
  @MaxLength(MAX_BODY_LENGTH * 2)
  text!: string;
}
