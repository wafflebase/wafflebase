import { Logger } from '@nestjs/common';
import yorkieSdk, { Document as YorkieDocument } from '@yorkie-js/sdk';
import type { PrismaService } from '../database/prisma.service';
import type { YorkieService } from '../yorkie/yorkie.service';
import type { NoteYorkieRoot } from '../yorkie/note-content';
import {
  SAMPLE_SEED_TIMEOUT_MS,
  SampleSeedService,
} from './sample-seed.service';
import { welcomeNoteMarkdown } from './welcome-note';

const WS = '11111111-1111-1111-1111-111111111111';

function uniqueViolation() {
  return Object.assign(new Error('Unique constraint failed'), {
    code: 'P2002',
    meta: { target: ['workspaceId', 'sampleKey'] },
  });
}

/**
 * Enough of Prisma for the seed: the workspace lookup, and a `document`
 * table that enforces `@@unique([workspaceId, sampleKey])`.
 */
function makePrisma() {
  const documents: Array<Record<string, unknown>> = [];
  let nextId = 1;
  const prisma = {
    workspace: {
      findUnique: jest.fn().mockResolvedValue({ slug: 'ada-s-workspace' }),
    },
    document: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        if (
          documents.some(
            (d) =>
              d.workspaceId === data.workspaceId &&
              d.sampleKey === data.sampleKey,
          )
        ) {
          return Promise.reject(uniqueViolation());
        }
        const row = { id: `doc-${nextId++}`, ...data };
        documents.push(row);
        return Promise.resolve({ id: row.id });
      }),
      delete: jest.fn(({ where }: { where: { id: string } }) => {
        const index = documents.findIndex((d) => d.id === where.id);
        const [row] = documents.splice(index, 1);
        return Promise.resolve(row);
      }),
    },
  };
  return { prisma, documents };
}

/**
 * A `YorkieService` double whose `withDocument` runs the callback against a
 * real (unattached) Yorkie document, so the test reads exactly what the seed
 * wrote, under the key it wrote it to.
 */
function makeYorkie() {
  const docs = new Map<string, YorkieDocument<NoteYorkieRoot>>();
  const withDocument = jest.fn(
    (
      documentId: string,
      callback: (doc: YorkieDocument<NoteYorkieRoot>) => unknown,
      options: { docKeyPrefix?: string },
    ) => {
      const key = `${options.docKeyPrefix}${documentId}`;
      const doc = new yorkieSdk.Document<NoteYorkieRoot>(key);
      docs.set(key, doc);
      return Promise.resolve(callback(doc));
    },
  );
  return { yorkie: { withDocument }, withDocument, docs };
}

function service(
  prisma: ReturnType<typeof makePrisma>['prisma'],
  yorkie: { withDocument: jest.Mock },
) {
  return new SampleSeedService(
    prisma as unknown as PrismaService,
    yorkie as unknown as YorkieService,
  );
}

describe('SampleSeedService.seedWelcome', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('creates one authorless note flagged as the welcome sample', async () => {
    const { prisma, documents } = makePrisma();
    const { yorkie, docs } = makeYorkie();

    await service(prisma, yorkie).seedWelcome(WS);

    expect(documents).toEqual([
      {
        id: 'doc-1',
        title: 'Welcome to Wafflebase',
        type: 'note',
        workspaceId: WS,
        authorID: null,
        sampleKey: 'welcome',
      },
    ]);
    const content = docs.get('note-doc-1')?.getRoot().content;
    expect(content?.toString()).toBe(
      welcomeNoteMarkdown({ workspaceSlug: 'ada-s-workspace' }),
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('is a no-op the second time (the unique index says it is seeded)', async () => {
    const { prisma, documents } = makePrisma();
    const { yorkie, withDocument } = makeYorkie();
    const seeder = service(prisma, yorkie);

    await seeder.seedWelcome(WS);
    await seeder.seedWelcome(WS);

    expect(documents).toHaveLength(1);
    expect(withDocument).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('deletes the row and resolves when the Yorkie write fails', async () => {
    const { prisma, documents } = makePrisma();
    const yorkie = {
      withDocument: jest.fn().mockRejectedValue(new Error('yorkie is down')),
    };

    await expect(service(prisma, yorkie).seedWelcome(WS)).resolves.toBe(
      undefined,
    );

    expect(prisma.document.delete).toHaveBeenCalledWith({
      where: { id: 'doc-1' },
    });
    expect(documents).toHaveLength(0);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('yorkie is down'),
    );
  });

  it('resolves even when the rollback delete fails too', async () => {
    const { prisma } = makePrisma();
    prisma.document.delete.mockRejectedValue(new Error('db is down'));
    const yorkie = {
      withDocument: jest.fn().mockRejectedValue(new Error('yorkie is down')),
    };

    await expect(service(prisma, yorkie).seedWelcome(WS)).resolves.toBe(
      undefined,
    );
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('db is down'));
  });

  it('resolves when the row insert fails for another reason', async () => {
    const { prisma } = makePrisma();
    prisma.document.create.mockRejectedValue(new Error('db is down'));
    const { yorkie, withDocument } = makeYorkie();

    await expect(service(prisma, yorkie).seedWelcome(WS)).resolves.toBe(
      undefined,
    );
    expect(withDocument).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('db is down'));
  });

  it('does nothing for a workspace that no longer exists', async () => {
    const { prisma, documents } = makePrisma();
    prisma.workspace.findUnique.mockResolvedValue(null);
    const { yorkie } = makeYorkie();

    await service(prisma, yorkie).seedWelcome(WS);

    expect(documents).toHaveLength(0);
  });

  it('gives up after the timeout when Yorkie hangs', async () => {
    jest.useFakeTimers();
    const { prisma } = makePrisma();
    const yorkie = {
      withDocument: jest.fn(() => new Promise<never>(() => undefined)),
    };

    let settled = false;
    const seeding = service(prisma, yorkie)
      .seedWelcome(WS)
      .then(() => {
        settled = true;
      });

    await jest.advanceTimersByTimeAsync(SAMPLE_SEED_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await seeding;
    expect(settled).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('timed out'));
  });
});
