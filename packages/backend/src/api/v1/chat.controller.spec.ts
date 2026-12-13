import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ApiV1ChatController } from './chat.controller';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { assertAgentKeyScope } from '../../api-key/agent-key-scope';

const WS = 'ws-1';
const ME = 7;

function channel(over: Record<string, unknown>) {
  return {
    id: 'c-1',
    kind: 'public',
    name: 'general',
    topic: null,
    archived: false,
    isDefault: true,
    isMember: true,
    canManage: false,
    members: [],
    lastSeq: 0,
    lastReadSeq: 0,
    unreadCount: 0,
    mentionCount: 0,
    lastMessageAt: null,
    ...over,
  };
}

function harness() {
  const channels = {
    list: jest.fn().mockResolvedValue([
      channel({}),
      channel({ id: 'c-2', kind: 'private', name: 'ops', isDefault: false }),
      channel({
        id: 'c-3',
        kind: 'dm',
        name: null,
        isDefault: false,
        members: [
          { id: ME, username: 'me', photo: null, kind: 'person' },
          { id: 9, username: 'bob', photo: null, kind: 'person' },
        ],
      }),
    ]),
    resolve: jest.fn().mockResolvedValue({ channel: {}, ctx: {} }),
  };
  const messages = {
    post: jest.fn().mockResolvedValue({
      id: 'm-1',
      channelId: 'c-1',
      seq: 12,
      author: { id: ME, username: 'me', photo: null, kind: 'person' },
      body: 'hello **team**',
      createdAt: '2026-12-14T00:00:00.000Z',
      refs: [],
      reactions: [],
    }),
  };
  const controller = new ApiV1ChatController(
    channels as never,
    messages as never,
  );
  return { controller, channels, messages };
}

const apiKeyReq = {
  user: { id: ME, isApiKey: true, apiKeyId: 'key-1', scopes: ['write'] },
} as never;
const jwtReq = { user: { id: ME } } as never;

describe('ApiV1ChatController', () => {
  it('lists the channels the key’s user can read, DMs labelled', async () => {
    const { controller, channels } = harness();
    const res = await controller.list(WS, apiKeyReq);
    expect(channels.list).toHaveBeenCalledWith(ME, WS);
    expect(res.channels).toEqual([
      {
        id: 'c-1',
        name: 'general',
        kind: 'public',
        topic: null,
        isMember: true,
        archived: false,
      },
      expect.objectContaining({ id: 'c-2', name: 'ops', kind: 'private' }),
      expect.objectContaining({ id: 'c-3', name: 'bob', kind: 'dm' }),
    ]);
  });

  it('posts as the key’s user through the chat service, recording the key', async () => {
    const { controller, channels, messages } = harness();
    const res = await controller.post(WS, 'c-1', apiKeyReq, {
      text: 'hello **team**',
    });
    // Scoped to the route's workspace before posting.
    expect(channels.resolve).toHaveBeenCalledWith(ME, 'c-1', WS);
    expect(messages.post).toHaveBeenCalledWith(ME, 'c-1', {
      body: 'hello **team**',
      apiKeyId: 'key-1',
      viaToken: true,
    });
    expect(res).toEqual({
      id: 'm-1',
      channelId: 'c-1',
      seq: 12,
      body: 'hello **team**',
      author: { id: ME, username: 'me' },
      createdAt: '2026-12-14T00:00:00.000Z',
    });
  });

  it('records no key for a session caller', async () => {
    const { controller, messages } = harness();
    await controller.post(WS, 'c-1', jwtReq, { text: 'hi' });
    expect(messages.post).toHaveBeenCalledWith(ME, 'c-1', {
      body: 'hi',
      apiKeyId: undefined,
      viaToken: false,
    });
  });

  it('marks an OAuth-token post as token-borne so it cannot broadcast', async () => {
    const { controller, messages } = harness();
    const oauthReq = {
      user: {
        id: ME,
        isApiKey: true,
        oauthGrantId: 'g-1',
        scopes: ['read', 'write'],
      },
    } as never;
    await controller.post(WS, 'c-1', oauthReq, { text: '@channel hi' });
    expect(messages.post).toHaveBeenCalledWith(ME, 'c-1', {
      body: '@channel hi',
      apiKeyId: undefined,
      viaToken: true,
    });
  });

  it('does not post to a channel outside the workspace', async () => {
    const { controller, channels, messages } = harness();
    channels.resolve.mockRejectedValue(new NotFoundException());
    await expect(
      controller.post(WS, 'c-x', apiKeyReq, { text: 'hi' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(messages.post).not.toHaveBeenCalled();
  });

  describe('key scopes', () => {
    const ctx = (method: string, scopes: string[]) =>
      ({
        getClass: () => ApiV1ChatController,
        switchToHttp: () => ({
          getRequest: () => ({
            method,
            user: { id: ME, isApiKey: true, scopes },
          }),
        }),
      }) as never;

    it('needs write to post and only read to list', () => {
      const guard = new ApiKeyWriteScopeGuard();
      expect(() => guard.canActivate(ctx('POST', ['read']))).toThrow(
        ForbiddenException,
      );
      expect(guard.canActivate(ctx('POST', ['read', 'write']))).toBe(true);
      expect(guard.canActivate(ctx('GET', ['read']))).toBe(true);
    });

    it('stays closed to a bot’s agent-scoped key', () => {
      expect(() =>
        assertAgentKeyScope(
          { isApiKey: true, scopes: ['agent'] },
          ApiV1ChatController,
        ),
      ).toThrow(ForbiddenException);
      expect(() =>
        new ApiKeyWriteScopeGuard().canActivate(ctx('POST', ['agent'])),
      ).toThrow(ForbiddenException);
    });
  });
});
