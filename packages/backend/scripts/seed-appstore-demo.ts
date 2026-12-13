import fs from 'node:fs';
import path from 'node:path';
import { ConfigService } from '@nestjs/config';
import { initialSpreadsheetDocument } from '@wafflebase/sheets';
import type { SheetChart, SpreadsheetDocument } from '@wafflebase/sheets';
import { PrismaService } from '../src/database/prisma.service';
import { YorkieService } from '../src/yorkie/yorkie.service';
import { parseCharts } from '../src/yorkie/worksheet-charts';
import { parseRangeStyles } from '../src/yorkie/worksheet-styles';
import { writeContent } from '../src/template/seed/seed-templates';
import {
  createDefaultChannel,
  joinDefaultChannel,
} from '../src/chat/default-channel';
import { ChatDocumentRefService } from '../src/chat/chat-document-refs';
import {
  DOCUMENTS,
  FOLDERS,
  LAUNCH_CHANNEL,
  LAUNCH_LAST_READ,
  LAUNCH_MESSAGES,
  NOTIFICATIONS_AGO,
  SHEET_RANGE_STYLES,
  SHEET_TAB_NAME,
  USERS,
  WORKSPACE,
  briefDocument,
  roadmapDeck,
  sheetCells,
  sheetChart,
  type UserKey,
} from './appstore-demo/data';

/**
 * Seed the "Juniper Labs" demo workspace the App Store screenshots are taken
 * in, on a local dev stack (docs/design/app-store-screenshots.md):
 *
 *   pnpm backend seed:appstore-demo
 *
 * Idempotent: every row is found by its natural key (email, slug, name,
 * title) and updated, or created when missing, so a re-run converges on the
 * same workspace. The `#launch` thread and Maya's notifications are rewritten
 * whole, every timestamp is shifted relative to now, and the sheet, doc and
 * deck content is rewritten in Yorkie — which also repairs a local Yorkie
 * that lost its in-memory documents on restart.
 *
 * Settings come from the environment, else `packages/backend/.env`. The seed
 * refuses to run unless the database and Yorkie are on this machine.
 */

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** Fill `process.env` from `packages/backend/.env` without overriding it. */
function loadDotEnv(): void {
  const file = path.resolve(__dirname, '../.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match || process.env[match[1]] !== undefined) continue;
    process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

/**
 * Throws unless `url` points at this machine, so a production URL left in the
 * environment fails before any write.
 */
function assertLocalUrl(name: string, url: string | undefined): void {
  if (!url) throw new Error(`${name} is not set`);
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    throw new Error(`${name} is not a URL: refusing to seed`);
  }
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      `${name} points at ${host}, not this machine. The App Store demo seed ` +
        'only runs against a local dev stack.',
    );
  }
}

async function main(): Promise<void> {
  loadDotEnv();
  assertLocalUrl('DATABASE_URL', process.env.DATABASE_URL);
  process.env.YORKIE_RPC_ADDR ??= 'http://localhost:8080';
  assertLocalUrl('YORKIE_RPC_ADDR', process.env.YORKIE_RPC_ADDR);
  const frontendUrl = (
    process.env.FRONTEND_URL ?? 'http://localhost:5173'
  ).replace(/\/$/, '');

  const config = new ConfigService(process.env);
  const prisma = new PrismaService();
  const yorkie = new YorkieService(config);
  const now = Date.now();
  const ago = (ms: number) => new Date(now - ms);

  try {
    // Users ---------------------------------------------------------------
    const userIds = {} as Record<UserKey, number>;
    for (const u of USERS) {
      const user = await prisma.user.upsert({
        where: { email: u.email },
        create: {
          authProvider: 'github',
          username: u.username,
          email: u.email,
          // Past onboarding, so no welcome dialog covers the screenshots.
          onboardingPromptedAt: ago(10 * 24 * 3600e3),
          onboardingChecklistDismissedAt: ago(10 * 24 * 3600e3),
        },
        update: { username: u.username },
      });
      userIds[u.key] = user.id;
    }
    const ownerId = userIds[USERS[0].key];

    // Workspace, members, #general -----------------------------------------
    let workspace = await prisma.workspace.findUnique({
      where: { slug: WORKSPACE.slug },
    });
    if (!workspace) {
      workspace = await prisma.$transaction(async (tx) => {
        const created = await tx.workspace.create({
          data: { name: WORKSPACE.name, slug: WORKSPACE.slug },
        });
        await tx.workspaceMember.create({
          data: { workspaceId: created.id, userId: ownerId, role: 'owner' },
        });
        await createDefaultChannel(tx, created.id, ownerId);
        return created;
      });
    }
    const workspaceId = workspace.id;
    for (const u of USERS) {
      const userId = userIds[u.key];
      const role = userId === ownerId ? 'owner' : 'member';
      await prisma.workspaceMember.upsert({
        where: { workspaceId_userId: { workspaceId, userId } },
        create: { workspaceId, userId, role },
        update: { role },
      });
      await prisma.$transaction((tx) =>
        joinDefaultChannel(tx, workspaceId, userId),
      );
    }
    // A new #general opens with a welcome its owner has not read; mark it
    // read so the channel list shows no unread #general.
    const general = await prisma.chatChannel.findUnique({
      where: { defaultKey: workspaceId },
    });
    if (general) {
      await prisma.chatChannelMember.updateMany({
        where: { channelId: general.id },
        data: { lastReadSeq: general.lastSeq },
      });
    }

    // Folders --------------------------------------------------------------
    for (const f of FOLDERS) {
      const existing = await prisma.folder.findFirst({
        where: { workspaceId, name: f.name, parentId: null },
      });
      const data = { authorID: ownerId, createdAt: ago(f.createdAgo) };
      if (existing) {
        await prisma.folder.update({ where: { id: existing.id }, data });
      } else {
        await prisma.folder.create({
          data: { ...data, workspaceId, name: f.name },
        });
      }
    }

    // Documents ------------------------------------------------------------
    const docIds: Partial<Record<'roadmap' | 'brief' | 'revenue', string>> = {};
    const docTimes: Array<{ id: string; createdAt: Date; updatedAt: Date }> =
      [];
    for (const d of DOCUMENTS) {
      const data = {
        authorID: userIds[d.author],
        folderId: null,
        createdAt: ago(d.createdAgo),
        updatedAt: ago(d.updatedAgo),
      };
      const existing = await prisma.document.findFirst({
        where: { workspaceId, title: d.title, type: d.type, deletedAt: null },
      });
      const doc = existing
        ? await prisma.document.update({ where: { id: existing.id }, data })
        : await prisma.document.create({
            data: { ...data, workspaceId, title: d.title, type: d.type },
          });
      if (d.key !== 'other') docIds[d.key] = doc.id;
      docTimes.push({
        id: doc.id,
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
      });
    }

    // Yorkie content -------------------------------------------------------
    await writeContent(yorkie, docIds.roadmap!, {
      kind: 'slides',
      document: roadmapDeck(),
    });
    await writeContent(yorkie, docIds.brief!, {
      kind: 'doc',
      document: briefDocument(),
    });
    await writeContent(yorkie, docIds.revenue!, {
      kind: 'sheet',
      tabName: SHEET_TAB_NAME,
      cells: sheetCells(),
    });
    // Formatting and the chart, written the way the v1 worksheet styles and
    // charts endpoints write them (`worksheet-*.controller.ts`).
    await yorkie.withDocument<void, SpreadsheetDocument>(
      docIds.revenue!,
      (doc) => {
        doc.update((root) => {
          const tabId = root.tabOrder[0];
          const ws = root.sheets[tabId] as unknown as {
            rangeStyles?: unknown;
            charts?: Record<string, SheetChart>;
          };
          ws.rangeStyles = parseRangeStyles({
            rangeStyles: SHEET_RANGE_STYLES,
          });
          ws.charts = {};
          for (const chart of parseCharts({ charts: [sheetChart(tabId)] })) {
            ws.charts[chart.id] = chart;
          }
        });
      },
      { initialRoot: initialSpreadsheetDocument() },
    );

    // #launch --------------------------------------------------------------
    const channelData = {
      kind: 'public',
      topic: LAUNCH_CHANNEL.topic,
      createdBy: ownerId,
      archivedAt: null,
      createdAt: ago(LAUNCH_CHANNEL.createdAgo),
      lastSeq: LAUNCH_MESSAGES.length,
      lastMessageAt: ago(LAUNCH_MESSAGES[LAUNCH_MESSAGES.length - 1].ago),
    };
    const channel = await prisma.chatChannel.upsert({
      where: {
        workspaceId_name: { workspaceId, name: LAUNCH_CHANNEL.name },
      },
      create: { ...channelData, workspaceId, name: LAUNCH_CHANNEL.name },
      update: channelData,
    });
    // The thread is rewritten whole: a re-run must not stack a second copy,
    // and seq numbers restart at 1.
    await prisma.chatMessage.deleteMany({ where: { channelId: channel.id } });
    for (const u of USERS) {
      const userId = userIds[u.key];
      const lastReadSeq = LAUNCH_LAST_READ[u.key];
      await prisma.chatChannelMember.upsert({
        where: { channelId_userId: { channelId: channel.id, userId } },
        create: {
          channelId: channel.id,
          userId,
          lastReadSeq,
          joinedAt: ago(LAUNCH_CHANNEL.createdAgo),
        },
        update: { lastReadSeq },
      });
    }
    const refs = new ChatDocumentRefService(prisma, config);
    const briefLink = `[Mobile Editor Launch Brief](${frontendUrl}/d/${docIds.brief})`;
    for (const [i, m] of LAUNCH_MESSAGES.entries()) {
      const body = m.body.replace('{brief}', briefLink);
      const message = await prisma.chatMessage.create({
        data: {
          channelId: channel.id,
          seq: i + 1,
          authorId: userIds[m.author],
          body,
          createdAt: ago(m.ago),
          // Chips are ordered by their first reaction, so stamp them in the
          // order listed.
          reactions: {
            create: m.reactions
              .flatMap(([emoji, users]) =>
                users.map((user) => ({ emoji, user })),
              )
              .map(({ emoji, user }, j) => ({
                emoji,
                userId: userIds[user],
                createdAt: ago(m.ago - (j + 1) * 30e3),
              })),
          },
        },
      });
      if (body !== m.body) {
        // The same sync a post runs, so the link renders as a document card.
        const synced = await refs.sync(message.id, channel, body);
        if (synced.length === 0) {
          throw new Error(
            `the brief link in #${LAUNCH_CHANNEL.name} did not resolve to a ` +
              `document card; is FRONTEND_URL (${frontendUrl}) the app's origin?`,
          );
        }
      }
    }

    // Document times, once more and last: a Yorkie write above can reach the
    // backend's event webhook, which stamps `updatedAt` with "now"
    // (docs/design/documents-last-modified.md).
    for (const t of docTimes) {
      await prisma.document.update({
        where: { id: t.id },
        data: { createdAt: t.createdAt, updatedAt: t.updatedAt },
      });
    }

    // Maya's bell ----------------------------------------------------------
    await prisma.notification.deleteMany({
      where: {
        recipientId: ownerId,
        workspaceId,
        type: 'workspace_member_joined',
      },
    });
    const teammates = USERS.filter((u) => userIds[u.key] !== ownerId);
    await prisma.notification.createMany({
      data: teammates.map((u, i) => ({
        type: 'workspace_member_joined',
        recipientId: ownerId,
        actorId: userIds[u.key],
        workspaceId,
        createdAt: ago(NOTIFICATIONS_AGO - i * 1000),
      })),
    });

    console.log(
      [
        `Seeded ${WORKSPACE.name} (${workspaceId}); sign in as user ${ownerId} (${USERS[0].email}).`,
        `  documents  ${frontendUrl}/w/${WORKSPACE.slug}/documents`,
        `  sheet      ${frontendUrl}/s/${docIds.revenue}`,
        `  doc        ${frontendUrl}/d/${docIds.brief}`,
        `  slides     ${frontendUrl}/p/${docIds.roadmap}`,
        `  chat       ${frontendUrl}/w/${WORKSPACE.slug}/chat/${channel.id}`,
      ].join('\n'),
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
