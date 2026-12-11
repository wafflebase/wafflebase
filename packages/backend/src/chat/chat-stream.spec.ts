import { MessageEvent } from '@nestjs/common';
import { Subject, firstValueFrom, toArray } from 'rxjs';
import { chatStream } from './chat-stream';
import { ChatHubEvent } from './chat.types';

type MsgEvent = ChatHubEvent;

/** Drive the stream with hand-fed sources and record what a client sees. */
function harness() {
  const hub = new Subject<MsgEvent>();
  const heartbeat = new Subject<void>();
  const seen: MessageEvent[] = [];
  const sub = chatStream({ hub, heartbeat }).subscribe((e) => seen.push(e));
  return { hub, heartbeat, seen, stop: () => sub.unsubscribe() };
}

describe('chatStream', () => {
  it('emits ready first', () => {
    const h = harness();

    expect(h.seen).toEqual([{ type: 'ready', data: {} }]);
  });

  describe('typing and presence (chat-presence.md)', () => {
    it('sends the connection id in every ready', () => {
      const hub = new Subject<MsgEvent>();
      const seen: MessageEvent[] = [];
      chatStream({
        hub,
        heartbeat: new Subject<void>(),
        connectionId: 'conn-1',
      }).subscribe((e) => seen.push(e));
      hub.next({ t: 'ready' });
      expect(seen).toEqual([
        { type: 'ready', data: { connectionId: 'conn-1' } },
        { type: 'ready', data: { connectionId: 'conn-1' } },
      ]);
    });

    it('maps typ to typing, prs to presence and loc to location, ids only', () => {
      const h = harness();
      h.hub.next({ t: 'typ', c: 'c1', w: 'w1', u: 4, r: null });
      h.hub.next({ t: 'prs', u: 4, s: 'away' });
      h.hub.next({ t: 'loc', u: 4, w: ['w1'] });
      expect(h.seen.slice(1)).toEqual([
        {
          type: 'typing',
          data: {
            workspaceId: 'w1',
            channelId: 'c1',
            threadRootId: null,
            userId: 4,
          },
        },
        { type: 'presence', data: { userId: 4, state: 'away' } },
        { type: 'location', data: { userId: 4 } },
      ]);
    });
  });

  it('maps hub events to message events with no body', () => {
    const h = harness();

    h.hub.next({ t: 'msg', c: 'c1', w: 'w1', s: 7, r: 'root', a: 3, i: true });

    expect(h.seen[1]).toEqual({
      type: 'message',
      data: {
        workspaceId: 'w1',
        channelId: 'c1',
        seq: 7,
        threadRootId: 'root',
        authorId: 3,
        alsoInChannel: true,
      },
    });
  });

  it('maps an edit or delete to an update event with ids only', () => {
    const h = harness();

    h.hub.next({ t: 'upd', c: 'c1', w: 'w1', id: 'm9', r: 'root' });

    expect(h.seen[1]).toEqual({
      type: 'update',
      data: {
        workspaceId: 'w1',
        channelId: 'c1',
        messageId: 'm9',
        threadRootId: 'root',
      },
    });
  });

  it('maps a reaction change to a reaction event with ids only', () => {
    const h = harness();

    h.hub.next({ t: 'rct', c: 'c1', w: 'w1', id: 'm9', r: null });

    expect(h.seen[1]).toEqual({
      type: 'reaction',
      data: {
        workspaceId: 'w1',
        channelId: 'c1',
        messageId: 'm9',
        threadRootId: null,
      },
    });
  });

  it('maps a channel metadata change to a channel event with ids only', () => {
    const h = harness();

    h.hub.next({ t: 'chn', c: 'c1', w: 'w1' });

    expect(h.seen[1]).toEqual({
      type: 'channel',
      data: { workspaceId: 'w1', channelId: 'c1' },
    });
  });

  it('maps emj to emoji with the workspace id, not to message', () => {
    const h = harness();

    h.hub.next({ t: 'emj', w: 'w1' });

    expect(h.seen[1]).toEqual({ type: 'emoji', data: { workspaceId: 'w1' } });
  });

  it('passes a hub resync on as another ready', () => {
    const h = harness();

    h.hub.next({ t: 'ready' });

    expect(h.seen).toEqual([
      { type: 'ready', data: {} },
      { type: 'ready', data: {} },
    ]);
  });

  it('heartbeats on the interval', () => {
    const h = harness();

    h.heartbeat.next();
    h.heartbeat.next();

    expect(h.seen.slice(1)).toEqual([
      { type: 'ping', data: '' },
      { type: 'ping', data: '' },
    ]);
  });

  it('stops forwarding after unsubscribe', () => {
    const h = harness();
    h.stop();

    h.hub.next({
      t: 'msg',
      c: 'c1',
      w: 'w1',
      s: 1,
      r: null,
      a: null,
      i: false,
    });
    h.heartbeat.next();

    expect(h.seen).toHaveLength(1);
  });

  it('completes when the hub completes', async () => {
    const hub = new Subject<MsgEvent>();
    const heartbeat = new Subject<void>();
    const done = firstValueFrom(chatStream({ hub, heartbeat }).pipe(toArray()));

    hub.complete();

    expect(await done).toEqual([{ type: 'ready', data: {} }]);
  });
});
