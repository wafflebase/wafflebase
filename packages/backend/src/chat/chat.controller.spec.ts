import { NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AuthenticatedRequest } from '../auth/auth.types';
import { UserThrottlerGuard } from '../notification/user-throttler.guard';
import { ChatChannelService } from './chat-channel.service';
import { ChatDocumentRefService } from './chat-document-refs';
import { ChatMessageService } from './chat-message.service';
import { ChatController } from './chat.controller';

/**
 * Every route that writes a message — post, edit, delete — is bounded per
 * user at the same pace. An edit is not cheaper than a post: it rewrites
 * bell previews and can add a mention (`syncChatMessage`), so an unthrottled
 * edit loop that toggles a mention out and back in would ping a peer as
 * fast as the client can send.
 */
describe('ChatController throttling', () => {
  const proto = ChatController.prototype as unknown as Record<
    string,
    () => unknown
  >;

  it.each(['post', 'edit', 'remove'])(
    '%s is throttled per user at the post pace',
    (handler) => {
      const fn = proto[handler];
      const guards = Reflect.getMetadata(GUARDS_METADATA, fn) as unknown[];
      expect(guards).toContain(UserThrottlerGuard);
      expect(Reflect.getMetadata('THROTTLER:LIMITdefault', fn)).toBe(30);
      expect(Reflect.getMetadata('THROTTLER:TTLdefault', fn)).toBe(10_000);
    },
  );

  // Files re-sorts the channel's whole ref set per page, shared-in scans a
  // document's refs, and discussed scans every recent ref in the caller's
  // channels, so a user cycling addresses must still be bounded.
  it.each(['files', 'sharedIn', 'discussed'])(
    '%s is throttled per user at the ref-read pace',
    (handler) => {
      const fn = proto[handler];
      const guards = Reflect.getMetadata(GUARDS_METADATA, fn) as unknown[];
      expect(guards).toContain(UserThrottlerGuard);
      expect(Reflect.getMetadata('THROTTLER:LIMITdefault', fn)).toBe(120);
      expect(Reflect.getMetadata('THROTTLER:TTLdefault', fn)).toBe(60_000);
    },
  );
});

describe('ChatController.discussed', () => {
  function controller(
    assertWorkspaceMember: jest.Mock,
    discussed: jest.Mock,
  ): ChatController {
    return new ChatController(
      { assertWorkspaceMember } as unknown as ChatChannelService,
      {} as ChatMessageService,
      { discussed } as unknown as ChatDocumentRefService,
    );
  }
  const req = { user: { id: '7' } } as unknown as AuthenticatedRequest;

  it('checks membership first, then reads with the resolved id', async () => {
    const calls: string[] = [];
    const row = {
      documentId: 'doc-1',
      channelId: 'ch-1',
      sharedAt: '2026-12-01T00:00:00.000Z',
      seq: '12',
    };
    const member = jest.fn(() => {
      calls.push('member');
      return Promise.resolve({ workspaceId: 'ws-id' });
    });
    const discussed = jest.fn(() => {
      calls.push('read');
      return Promise.resolve([row]);
    });
    await expect(
      controller(member, discussed).discussed('ws-slug', req),
    ).resolves.toEqual({ documents: [row] });
    expect(member).toHaveBeenCalledWith(7, 'ws-slug');
    expect(discussed).toHaveBeenCalledWith(7, 'ws-id');
    expect(calls).toEqual(['member', 'read']);
  });

  it('reads nothing for a caller outside the workspace', async () => {
    const member = jest.fn().mockRejectedValue(new NotFoundException());
    const discussed = jest.fn();
    await expect(
      controller(member, discussed).discussed('ws', req),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(discussed).not.toHaveBeenCalled();
  });
});
