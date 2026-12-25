import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { ChatChannelService } from './chat-channel.service';
import { ChatDisabledException } from './chat-enabled';
import { ChatSearchService, likePattern, searchSnippet } from './chat-search';

describe('likePattern', () => {
  it('matches anywhere and takes the wildcards literally', () => {
    expect(likePattern('plan')).toBe('%plan%');
    expect(likePattern('100%')).toBe('%100\\%%');
    expect(likePattern('a_b')).toBe('%a\\_b%');
    expect(likePattern('C:\\tmp')).toBe('%C:\\\\tmp%');
  });
});

describe('searchSnippet', () => {
  it('returns a short body whole, as plain text on one line', () => {
    expect(searchSnippet('**Ship** it\nwith @[minji](42) today', 'ship')).toBe(
      'Ship it with @minji today',
    );
  });

  it('cuts a long body to a window just before the first match', () => {
    const body = `${'a'.repeat(300)} needle ${'b'.repeat(300)}`;
    const snippet = searchSnippet(body, 'NEEDLE');
    expect(snippet.startsWith('…')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
    expect(snippet).toContain('needle');
    // The lead before the match is kept short, so the match stays in view.
    expect(snippet.indexOf('needle')).toBeLessThanOrEqual(52);
  });

  it('shows the start when the match is only in markup', () => {
    const body = `@[minji](4242) ${'x'.repeat(300)}`;
    const snippet = searchSnippet(body, '4242');
    expect(snippet.startsWith('@minji')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
  });

  it('never splits an emoji at a cut', () => {
    const body = `${'😀'.repeat(200)} needle`;
    const snippet = searchSnippet(body, 'needle');
    expect(snippet).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(snippet).not.toMatch(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  });
});

describe('ChatSearchService.search', () => {
  const row = (
    id: string,
    authorId: number | null = 1,
    systemKind: string | null = null,
  ) => ({
    id,
    channelId: 'c1',
    seq: 7n,
    threadRootId: null,
    authorId,
    systemKind,
    body: `hello ${id}`,
    createdAt: new Date('2026-12-01T10:00:00Z'),
  });

  function service(rows: ReturnType<typeof row>[] = [], member = true) {
    const queryRaw = jest.fn().mockResolvedValue(rows);
    const userFindMany = jest
      .fn()
      .mockResolvedValue([
        { id: 1, username: 'minji', photo: null, kind: 'person' },
      ]);
    const prisma = {
      $queryRaw: queryRaw,
      user: { findMany: userFindMany },
    } as unknown as PrismaService;
    const assertChatMember = jest.fn(() =>
      member
        ? Promise.resolve({ workspaceId: 'ws-1', role: 'member' })
        : Promise.reject(new NotFoundException('Workspace not found')),
    );
    const channels = {
      assertChatMember,
    } as unknown as ChatChannelService;
    return {
      svc: new ChatSearchService(prisma, channels),
      queryRaw,
      userFindMany,
      assertChatMember,
    };
  }

  function sent(queryRaw: jest.Mock) {
    const [strings, ...values] = queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    return { sql: strings.join('?'), values };
  }

  it('refuses a query shorter than two characters, after trimming', async () => {
    const { svc, queryRaw } = service();
    await expect(svc.search(7, 'ws', { q: '  a ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('says chat is off before it says a query is too short', async () => {
    const { svc, assertChatMember } = service();
    assertChatMember.mockRejectedValue(new ChatDisabledException());
    await expect(svc.search(7, 'ws', { q: 'a' })).rejects.toBeInstanceOf(
      ChatDisabledException,
    );
  });

  it('is a 404 outside the workspace, before any search', async () => {
    const { svc, queryRaw } = service([], false);
    await expect(svc.search(7, 'ws', { q: 'plan' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('searches only live messages in channels the caller is a member of', async () => {
    const { svc, queryRaw } = service();
    await svc.search(7, 'acme', { q: ' 50%_off ' });
    const { sql, values } = sent(queryRaw);
    expect(sql).toContain('JOIN "ChatChannelMember" cm');
    expect(sql).toContain('cm."userId" = ?');
    expect(sql).toContain('c."workspaceId" = ?');
    expect(sql).toContain('m."deletedAt" IS NULL');
    expect(sql).toContain("m.body ILIKE ? ESCAPE '\\'");
    expect(sql).toContain('ORDER BY m."createdAt" DESC, m.id DESC');
    expect(values).toEqual(
      expect.arrayContaining([7, 'ws-1', '%50\\%\\_off%']),
    );
  });

  it('asks one row past the page and answers a cursor only when it came', async () => {
    const { svc, queryRaw } = service([row('m1'), row('m2'), row('m3')]);
    const page = await svc.search(7, 'ws', { q: 'hello', limit: 2 });
    expect(sent(queryRaw).values.at(-1)).toBe(3);
    expect(page.results.map((r) => r.messageId)).toEqual(['m1', 'm2']);
    expect(page.cursor).toBe('m2');

    const last = service([row('m1')]);
    const end = await last.svc.search(7, 'ws', { q: 'hello', limit: 2 });
    expect(end.cursor).toBeNull();
  });

  it('continues after the cursor message, looked up within the same scope', async () => {
    const { svc, queryRaw } = service();
    await svc.search(7, 'ws', { q: 'hello', before: 'm9' });
    // The cursor clause is a nested `Prisma.sql` fragment among the values.
    const after = sent(queryRaw).values.find(
      (v): v is Prisma.Sql => typeof (v as Prisma.Sql | null)?.sql === 'string',
    );
    expect(after?.sql).toContain('(m."createdAt", m.id) <');
    expect(after?.sql).toContain('bm."userId" = ?');
    expect(after?.values).toEqual([7, 'm9']);
  });

  it('maps rows to results with their author and a snippet', async () => {
    const { svc, userFindMany } = service([row('m1'), row('m2', null)]);
    const { results } = await svc.search(7, 'ws', { q: 'hello' });
    expect(userFindMany).toHaveBeenCalledTimes(1);
    expect(results).toEqual([
      {
        messageId: 'm1',
        channelId: 'c1',
        seq: 7,
        threadRootId: null,
        author: { id: 1, username: 'minji', photo: null, kind: 'person' },
        systemKind: null,
        createdAt: '2026-12-01T10:00:00.000Z',
        snippet: 'hello m1',
      },
      expect.objectContaining({ messageId: 'm2', author: null }),
    ]);
  });

  it('carries systemKind so the welcome is not read as a deleted user', async () => {
    const { svc, queryRaw } = service([row('m1', null, 'welcome')]);
    const { results } = await svc.search(7, 'ws', { q: 'hello' });
    expect(sent(queryRaw).sql).toContain('m."systemKind"');
    expect(results[0]).toMatchObject({ author: null, systemKind: 'welcome' });
  });
});
