import { BroadcastContext, mayBroadcast } from './chat-access';
import {
  BROADCAST_MAX_RECIPIENTS,
  BroadcastKind,
  broadcastRateLimited,
  broadcastsIn,
} from './chat-broadcast';

const base: BroadcastContext = {
  kind: 'public',
  threadRootId: null,
  alsoInChannel: false,
  authorKind: 'person',
  apiKeyId: null,
  mode: 'post',
  stored: new Set(),
  personMembers: 10,
};

describe('mayBroadcast', () => {
  type Row = [string, Partial<BroadcastContext>, boolean];
  const rows: Row[] = [
    ['a top-level post in a public channel', {}, true],
    ['a top-level post in a private channel', { kind: 'private' }, true],
    ['a DM', { kind: 'dm' }, false],
    ['a thread-only reply', { threadRootId: 'r1' }, false],
    [
      'a reply also sent to the channel',
      { threadRootId: 'r1', alsoInChannel: true },
      true,
    ],
    ['a bot', { authorKind: 'bot' }, false],
    ['a post through an API key', { apiKeyId: 'k1' }, false],
    ['a post through an OAuth token', { viaToken: true }, false],
    ['an edit that introduces it', { mode: 'edit' }, false],
    [
      'an edit that keeps it',
      { mode: 'edit', stored: new Set<BroadcastKind>(['channel', 'here']) },
      true,
    ],
    ['a channel at the cap', { personMembers: BROADCAST_MAX_RECIPIENTS }, true],
    [
      'a channel over the cap',
      { personMembers: BROADCAST_MAX_RECIPIENTS + 1 },
      false,
    ],
  ];
  it.each(rows)('%s', (_name, over, allowed) => {
    const ctx = { ...base, ...over };
    expect(mayBroadcast(ctx, 'channel')).toBe(allowed);
    expect(mayBroadcast(ctx, 'here')).toBe(allowed);
  });

  it('keeps on edit only the broadcast the stored body held', () => {
    const ctx: BroadcastContext = {
      ...base,
      mode: 'edit',
      stored: new Set<BroadcastKind>(['here']),
    };
    expect(mayBroadcast(ctx, 'here')).toBe(true);
    expect(mayBroadcast(ctx, 'channel')).toBe(false);
  });
});

describe('broadcastsIn', () => {
  it('finds broadcast tokens and ignores user tokens and plain text', () => {
    expect([
      ...broadcastsIn('@[channel](!channel) and @[kim](7) @here'),
    ]).toEqual(['channel']);
    expect([...broadcastsIn('@[here](!here)')]).toEqual(['here']);
    expect(broadcastsIn('@channel @here [x](!channel)').size).toBe(0);
  });

  it('ignores broadcast tokens inside code', () => {
    expect(broadcastsIn('`@[channel](!channel)`').size).toBe(0);
    expect(broadcastsIn('```\n@[here](!here)\n```').size).toBe(0);
    expect([...broadcastsIn('`x` @[here](!here)')]).toEqual(['here']);
  });
});

describe('broadcastRateLimited', () => {
  it('is a 429 with a code and a sentence that names the channel', () => {
    const err = broadcastRateLimited('q4-planning', 'channel');
    expect(err.getStatus()).toBe(429);
    expect(err.getResponse()).toEqual({
      statusCode: 429,
      code: 'broadcast_rate_limited',
      message:
        "You've notified #q4-planning twice in 10 minutes. Remove @channel or try again later.",
    });
  });
});
