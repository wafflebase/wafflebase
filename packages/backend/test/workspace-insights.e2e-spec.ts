import { randomUUID } from 'crypto';
import { ChatPresenceService } from 'src/chat/chat-presence.service';
import { PrismaService } from 'src/database/prisma.service';
import { WorkspaceInsightsService } from 'src/analytics/workspace-insights.service';
import {
  describeDb,
  setIntegrationEnvDefaults,
} from './helpers/integration-helpers';

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

/**
 * The Realtime/Content/Sharing SQL against a real database
 * (`docs/design/workspace-analytics-tabs.md`). Every row lives in fresh
 * workspaces with fresh users, so the suite never clears the database.
 */
describeDb('Workspace insights integration', () => {
  let prisma: PrismaService;
  let insights: WorkspaceInsightsService;
  let presence: ChatPresenceService;

  beforeAll(async () => {
    setIntegrationEnvDefaults();
    prisma = new PrismaService();
    await prisma.$connect();
    insights = new WorkspaceInsightsService(prisma);
    presence = new ChatPresenceService(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const tag = randomUUID().slice(0, 8);
  let seq = 0;

  async function user(opts: { showDocument?: boolean; kind?: string } = {}) {
    seq += 1;
    return prisma.user.create({
      data: {
        authProvider: 'github',
        username: `insights-${tag}-${seq}`,
        email: `insights-${tag}-${seq}@example.com`,
        presenceShowDocument: opts.showDocument ?? true,
        kind: opts.kind ?? 'person',
      },
    });
  }

  async function workspace(ownerId: number) {
    seq += 1;
    const ws = await prisma.workspace.create({
      data: { name: 'insights', slug: `insights-${tag}-${seq}` },
    });
    await prisma.workspaceMember.create({
      data: { workspaceId: ws.id, userId: ownerId, role: 'owner' },
    });
    return ws;
  }

  async function join(workspaceId: string, userId: number) {
    await prisma.workspaceMember.create({
      data: { workspaceId, userId, role: 'member' },
    });
  }

  async function doc(
    workspaceId: string,
    title: string,
    data: Partial<{
      type: string;
      createdAt: Date;
      updatedAt: Date;
      deletedAt: Date;
      fileSize: number;
    }> = {},
  ) {
    return prisma.document.create({ data: { workspaceId, title, ...data } });
  }

  async function tab(
    userId: number,
    state: 'active' | 'away',
    documentId: string | null,
    opts: { seenAgoMs?: number; movedAgoMs?: number } = {},
  ) {
    const now = Date.now();
    await prisma.chatPresence.create({
      data: {
        connectionId: randomUUID(),
        userId,
        state,
        documentId,
        seenAt: new Date(now - (opts.seenAgoMs ?? 0)),
        movedAt: new Date(now - (opts.movedAgoMs ?? 0)),
      },
    });
  }

  it('realtime places each other member on at most one live document', async () => {
    const viewer = await user();
    const ws = await workspace(viewer.id);
    const otherWs = await workspace(viewer.id);
    const doc1 = await doc(ws.id, 'Roadmap');
    const doc2 = await doc(ws.id, 'Budget');
    const trashed = await doc(ws.id, 'Gone', { deletedAt: new Date() });
    const foreign = await doc(otherWs.id, 'Elsewhere');

    const [a, b, c, d, e, f, g, i] = [
      await user(),
      await user(),
      await user({ showDocument: false }),
      await user(),
      await user(),
      await user(),
      await user(),
      await user(),
    ];
    const outsider = await user();
    const bot = await user({ kind: 'bot' });
    for (const m of [a, b, c, d, e, f, g, i, bot]) await join(ws.id, m.id);

    await tab(viewer.id, 'active', doc1.id); // the viewer: never counted
    await tab(a.id, 'active', doc1.id, { movedAgoMs: 5 * MIN });
    await tab(a.id, 'away', doc2.id); // an active tab outranks it
    await tab(b.id, 'active', doc1.id);
    await tab(c.id, 'active', doc1.id); // hides their document
    await tab(d.id, 'active', trashed.id);
    await tab(e.id, 'active', foreign.id);
    await tab(f.id, 'active', doc1.id, { seenAgoMs: 10 * MIN }); // dead row
    await tab(g.id, 'active', null);
    await tab(g.id, 'away', doc2.id);
    await tab(i.id, 'away', doc2.id);
    await tab(outsider.id, 'active', doc1.id); // not a member
    await tab(bot.id, 'active', doc1.id); // a bot: never counted

    const r = await insights.realtime(ws.id, viewer.id);
    expect(r.othersOnline).toBe(7); // a b c d e g i
    expect(r.documents).toEqual([
      {
        id: doc1.id,
        type: doc1.type,
        title: 'Roadmap',
        folderId: null,
        userIds: [a.id, b.id].sort((x, y) => x - y),
      },
      {
        id: doc2.id,
        type: doc2.type,
        title: 'Budget',
        folderId: null,
        userIds: [i.id],
      },
    ]);
    expect(r.othersElsewhere).toBe(4); // c d e g
    expect(r.shareViewersNow).toBeNull();

    // Same answer as the profile card's location, person by person.
    for (const m of [a, b, c, d, e, g, i]) {
      const loc = await presence.location(ws.id, m.id);
      const placed = r.documents.find((x) => x.userIds.includes(m.id));
      expect(loc?.kind === 'document' ? loc.id : undefined).toBe(placed?.id);
    }
  });

  it('realtime lists live documents edited in the last 30 minutes', async () => {
    const owner = await user();
    const ws = await workspace(owner.id);
    const now = Date.now();
    const fresh = await doc(ws.id, 'Fresh', {
      updatedAt: new Date(now - 2 * MIN),
    });
    const older = await doc(ws.id, 'Older', {
      updatedAt: new Date(now - 20 * MIN),
    });
    await doc(ws.id, 'Cold', { updatedAt: new Date(now - 40 * MIN) });
    await doc(ws.id, 'Trashed', {
      updatedAt: new Date(now - MIN),
      deletedAt: new Date(),
    });
    const r = await insights.realtime(ws.id, owner.id);
    expect(r.recentlyEdited.map((x) => x.id)).toEqual([fresh.id, older.id]);
    expect(r.othersOnline).toBe(0);
    expect(r.documents).toEqual([]);
  });

  it('content counts live documents and public-channel discussion in the window', async () => {
    const owner = await user();
    const ws = await workspace(owner.id);
    const otherWs = await workspace(owner.id);
    const now = Date.now();
    const from = new Date(now - 10 * DAY);
    const to = new Date(now + MIN); // rows below default to now()
    const d1 = new Date(now - 3 * DAY);
    d1.setUTCHours(23, 30, 0, 0);

    const hot = await doc(ws.id, 'Hot', { type: 'doc', createdAt: d1 });
    const warm = await doc(ws.id, 'Warm', {
      type: 'sheet',
      createdAt: new Date(d1.getTime() + 60 * MIN), // the next UTC day
      fileSize: 100,
    });
    const old = await doc(ws.id, 'Old', {
      type: 'pdf',
      createdAt: new Date(now - 200 * DAY),
      updatedAt: new Date(now - 120 * DAY),
      fileSize: 50,
    });
    const trashed = await doc(ws.id, 'Trashed', {
      createdAt: d1,
      deletedAt: new Date(),
      fileSize: 1000,
    });

    async function channel(kind: string, workspaceId = ws.id) {
      seq += 1;
      return prisma.chatChannel.create({
        data: {
          workspaceId,
          kind,
          name: kind === 'dm' ? null : `c-${seq}`,
        },
      });
    }
    let msgSeq = 0;
    async function mention(
      channelId: string,
      documentId: string,
      agoMs = DAY,
      deleted = false,
    ) {
      msgSeq += 1;
      const m = await prisma.chatMessage.create({
        data: {
          channelId,
          seq: BigInt(msgSeq),
          body: 'see doc',
          deletedAt: deleted ? new Date() : null,
        },
      });
      await prisma.chatDocumentRef.create({
        data: {
          messageId: m.id,
          documentId,
          channelId,
          createdAt: new Date(now - agoMs),
        },
      });
    }
    const pub = await channel('public');
    const priv = await channel('private');
    const dm = await channel('dm');
    const otherPub = await channel('public', otherWs.id);
    await mention(pub.id, hot.id);
    await mention(pub.id, hot.id);
    await mention(pub.id, hot.id, 30 * DAY); // before the window
    await mention(pub.id, hot.id, DAY, true); // deleted message
    await mention(pub.id, warm.id);
    await mention(pub.id, trashed.id);
    await mention(priv.id, warm.id);
    await mention(priv.id, warm.id);
    await mention(dm.id, warm.id);
    await mention(otherPub.id, warm.id); // another workspace's channel

    const c = await insights.content(ws.id, from, to);
    expect(c.totalDocuments).toBe(3);
    expect(c.storageBytes).toBe(150);
    expect(c.byType).toEqual([
      { type: 'doc', count: 1 },
      { type: 'pdf', count: 1 },
      { type: 'sheet', count: 1 },
    ]);
    const day = (t: Date) => t.toISOString().slice(0, 10);
    expect(c.createdByDay).toEqual([
      { date: day(d1), value: 1 },
      { date: day(new Date(d1.getTime() + DAY)), value: 1 },
    ]);
    expect(c.createdInRange).toBe(2);
    // Hot and Warm default updatedAt to now; Old was edited long ago.
    expect(c.editedInRange).toBe(2);
    expect(c.stale.map((s) => s.id)).toEqual([old.id]);
    expect(c.mostDiscussed).toEqual([
      { id: hot.id, type: 'doc', title: 'Hot', mentions: 2 },
      { id: warm.id, type: 'sheet', title: 'Warm', mentions: 1 },
    ]);
  });

  it('sharing lists unexpired links on live documents', async () => {
    const owner = await user();
    const ws = await workspace(owner.id);
    const otherWs = await workspace(owner.id);
    const live = await doc(ws.id, 'Plan');
    const trashed = await doc(ws.id, 'Trashed', { deletedAt: new Date() });
    const foreign = await doc(otherWs.id, 'Foreign');
    const now = Date.now();
    async function link(
      documentId: string,
      role: string,
      expiresAt: Date | null,
      createdAgoMs: number,
    ) {
      return prisma.shareLink.create({
        data: {
          documentId,
          role,
          createdBy: owner.id,
          expiresAt,
          createdAt: new Date(now - createdAgoMs),
        },
      });
    }
    const forever = await link(live.id, 'viewer', null, 3 * MIN);
    const soon = await link(
      live.id,
      'editor',
      new Date(now + 2 * DAY),
      2 * MIN,
    );
    const later = await link(live.id, 'viewer', new Date(now + 30 * DAY), MIN);
    await link(live.id, 'viewer', new Date(now - DAY), 0); // expired
    await link(trashed.id, 'viewer', null, 0);
    await link(foreign.id, 'viewer', null, 0);

    const s = await insights.sharing(ws.id);
    expect(s.totalLinks).toBe(3);
    expect(s.byRole).toEqual([
      { role: 'viewer', count: 2 },
      { role: 'editor', count: 1 },
    ]);
    expect(s.neverExpiring).toBe(1);
    expect(s.expiringSoon).toBe(1);
    expect(s.links.map((l) => l.id)).toEqual([later.id, soon.id, forever.id]);
    expect(s.links[2]).toEqual({
      id: forever.id,
      role: 'viewer',
      createdAt: forever.createdAt.toISOString(),
      expiresAt: null,
      creator: owner.username,
      document: { id: live.id, type: live.type, title: 'Plan' },
    });
  });
});
