import { ForbiddenException, HttpStatus } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

/** What an API, MCP or CLI caller branches on. */
export const CHAT_DISABLED_CODE = 'CHAT_DISABLED';

export const CHAT_DISABLED_MESSAGE =
  'Chat is turned off in this workspace. A workspace owner can turn it on in Workspace Settings.';

/**
 * A member used chat in a workspace whose `chatEnabled` is off
 * (docs/design/chat-first-workspace.md § Chat is opt-in). 403, not 404: the
 * caller belongs to the workspace, and the setting is no secret from them.
 *
 * The body answers every reader of an error: `message` for the web app, the
 * share extension and MCP (`V1Client`), and the `error: { code, message }`
 * envelope the CLI forwards as is. Without the envelope the CLI would report
 * the 403 as `AUTH_ERROR`, which a listening bot takes for a revoked key.
 */
export class ChatDisabledException extends ForbiddenException {
  constructor() {
    super({
      statusCode: HttpStatus.FORBIDDEN,
      message: CHAT_DISABLED_MESSAGE,
      error: { code: CHAT_DISABLED_CODE, message: CHAT_DISABLED_MESSAGE },
    });
  }
}

/**
 * Refuses unless chat is on in the workspace. For a caller already known to
 * belong to it that goes through neither `ChatChannelService.resolve` nor
 * `assertChatMember`, which check the setting themselves.
 */
export async function assertChatEnabled(
  prisma: Pick<PrismaService, 'workspace'>,
  workspaceId: string,
): Promise<void> {
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { chatEnabled: true },
  });
  if (!workspace?.chatEnabled) throw new ChatDisabledException();
}
