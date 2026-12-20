import {
  acquireSyncLock,
  parseSyncArgs,
  releaseSyncLock,
  selectSeeds,
  SYNC_LOCK_KEY,
  syncSeeds,
  type LockClient,
} from './sync-run';
import { registerRefusal, syncSkipHint } from './seed-routing';
import type { SeedThumbnail } from './template-sync';
import type { TemplateSeed } from './types';

const ENV = { INIT_CWD: '/work' };

describe('parseSyncArgs', () => {
  it('reads every option and resolves the directory where the operator ran it', () => {
    expect(
      parseSyncArgs(
        [
          '--author',
          '3',
          '--thumbnails',
          'thumbs',
          '--workspace',
          'ws-1',
          '--event-timeout',
          '5',
          'a',
          'b',
        ],
        ENV,
      ),
    ).toEqual({
      authorId: 3,
      thumbnails: '/work/thumbs',
      workspaceId: 'ws-1',
      eventTimeoutMs: 5_000,
      adopt: false,
      slugs: ['a', 'b'],
    });
  });

  it('takes --adopt as a flag with no value, anywhere among the arguments', () => {
    const base = ['--author', '3', '--thumbnails', '/t'];
    expect(parseSyncArgs(base, ENV).adopt).toBe(false);
    expect(parseSyncArgs([...base, '--adopt'], ENV)).toMatchObject({
      adopt: true,
      slugs: [],
    });
    // Not consumed as a value, and does not consume the slug after it.
    expect(
      parseSyncArgs(['--adopt', ...base, 'a', '--adopt', 'b'], ENV),
    ).toMatchObject({ adopt: true, authorId: 3, slugs: ['a', 'b'] });
  });

  it('falls back to SEED_AUTHOR_ID, and lets --author win over it', () => {
    const env = { ...ENV, SEED_AUTHOR_ID: '11' };
    expect(parseSyncArgs(['--thumbnails', '/t'], env).authorId).toBe(11);
    expect(
      parseSyncArgs(['--author', '3', '--thumbnails', '/t'], env).authorId,
    ).toBe(3);
  });

  it('leaves the workspace unrestricted only when --workspace is omitted', () => {
    expect(
      parseSyncArgs(['--author', '3', '--thumbnails', '/t'], ENV).workspaceId,
    ).toBeUndefined();
  });

  it('defaults the event timeout to 30 seconds', () => {
    expect(
      parseSyncArgs(['--author', '3', '--thumbnails', '/t'], ENV)
        .eventTimeoutMs,
    ).toBe(30_000);
  });

  it.each([
    [['--thumbnails', '/t'], /--author/],
    [['--author', '0', '--thumbnails', '/t'], /--author/],
    [['--author', 'x', '--thumbnails', '/t'], /--author/],
    [['--author', '3'], /--thumbnails is required/],
    [['--author', '3', '--thumbnails'], /needs a value/],
    [['--author', '--thumbnails', '/t'], /needs a value/],
    [
      ['--author', '3', '--thumbnails', '/t', '--event-timeout', '0'],
      /timeout/,
    ],
    [
      ['--author', '3', '--thumbnails', '/t', '--event-timeout', '1e308'],
      /timeout/,
    ],
    [
      ['--author', '3', '--thumbnails', '/t', '--event-timeout', '3601'],
      /at most 3600/,
    ],
    [['--author', '3', '--thumbnails', '/t', '--workspace', ''], /--workspace/],
    [
      ['--author', '3', '--thumbnails', '/t', '--workspace', ' '],
      /--workspace/,
    ],
    [['--author', '3', '--thumbnails', '/t', '--reset', 'x'], /Unknown option/],
  ])('refuses %j', (argv, message) => {
    expect(() => parseSyncArgs(argv, ENV)).toThrow(message);
  });
});

describe('selectSeeds', () => {
  const catalog = [{ slug: 'a' }, { slug: 'b' }] as TemplateSeed[];

  it('selects all, or the named slugs', () => {
    expect(selectSeeds(catalog, [])).toBe(catalog);
    expect(selectSeeds(catalog, ['b'])).toEqual([{ slug: 'b' }]);
  });

  it('refuses an unknown slug', () => {
    expect(() => selectSeeds(catalog, ['zz'])).toThrow(/zz/);
  });
});

describe('the single-run lock', () => {
  function client(locked: boolean) {
    const c = {
      connect: jest.fn(() => Promise.resolve()),
      query: jest.fn(() => Promise.resolve({ rows: [{ locked }] })),
      end: jest.fn(() => Promise.resolve()),
    };
    return c as typeof c & LockClient;
  }

  it('takes the advisory lock on its own connection', async () => {
    const c = client(true);
    await acquireSyncLock(c);
    expect(c.query).toHaveBeenCalledWith(
      'SELECT pg_try_advisory_lock($1) AS locked',
      [SYNC_LOCK_KEY],
    );
    expect(c.end).not.toHaveBeenCalled();

    await releaseSyncLock(c);
    expect(c.query).toHaveBeenLastCalledWith('SELECT pg_advisory_unlock($1)', [
      SYNC_LOCK_KEY,
    ]);
    expect(c.end).toHaveBeenCalled();
  });

  it('closes its connection when the lock query itself fails', async () => {
    const c = client(true);
    c.query.mockRejectedValueOnce(new Error('connection reset'));
    await expect(acquireSyncLock(c)).rejects.toThrow(/connection reset/);
    expect(c.end).toHaveBeenCalled();
  });

  it('closes its connection when connecting fails', async () => {
    const c = client(true);
    c.connect.mockRejectedValueOnce(new Error('refused'));
    await expect(acquireSyncLock(c)).rejects.toThrow(/refused/);
    expect(c.end).toHaveBeenCalled();
  });

  it('refuses a second run while the lock is held, and closes its connection', async () => {
    const c = client(false);
    await expect(acquireSyncLock(c)).rejects.toThrow(/holds the lock/);
    expect(c.end).toHaveBeenCalled();
  });
});

describe('syncSeeds', () => {
  const seeds = [
    { slug: 'deck', content: { kind: 'slides' } },
    { slug: 'prd', content: { kind: 'doc' } },
    { slug: 'broken', content: { kind: 'note' } },
  ] as TemplateSeed[];
  const thumb = { sha256: 'x' } as SeedThumbnail;

  it('hands only seeds with a thumbnail to the state machine', async () => {
    const syncOne = jest.fn((seed: TemplateSeed) =>
      Promise.resolve({
        slug: seed.slug,
        result: 'published' as const,
        detail: 'ok',
      }),
    );
    const lookups = {
      deck: { kind: 'ok' as const, thumbnail: thumb },
      prd: { kind: 'skipped' as const, reason: 'no renderer yet' },
      broken: { kind: 'failed' as const, reason: 'render threw' },
    };
    const report = jest.fn();

    const outcomes = await syncSeeds(
      seeds,
      { get: (slug) => Promise.resolve(lookups[slug as keyof typeof lookups]) },
      { syncOne },
      report,
    );

    expect(syncOne).toHaveBeenCalledTimes(1);
    expect(syncOne).toHaveBeenCalledWith(seeds[0], thumb);
    expect(outcomes).toEqual([
      { slug: 'deck', result: 'published', detail: 'ok' },
      {
        slug: 'prd',
        result: 'skipped',
        // Points the operator at the command that still handles the type.
        detail:
          'no thumbnail: no renderer yet; publish doc seeds with ' +
          '`pnpm backend register:templates` until the Phase 2 doc renderer lands',
      },
      {
        slug: 'broken',
        result: 'failed',
        detail: 'no thumbnail: render threw',
      },
    ]);
    expect(report).toHaveBeenCalledTimes(3);
  });

  it('fails only the seed whose thumbnail lookup throws', async () => {
    const syncOne = jest.fn((seed: TemplateSeed) =>
      Promise.resolve({
        slug: seed.slug,
        result: 'published' as const,
        detail: 'ok',
      }),
    );

    const outcomes = await syncSeeds(
      [seeds[2], seeds[0]],
      {
        get: (slug) =>
          slug === 'broken'
            ? Promise.reject(new Error('bad manifest entry'))
            : Promise.resolve({ kind: 'ok' as const, thumbnail: thumb }),
      },
      { syncOne },
    );

    expect(outcomes).toEqual([
      {
        slug: 'broken',
        result: 'failed',
        detail: 'no thumbnail: bad manifest entry',
      },
      { slug: 'deck', result: 'published', detail: 'ok' },
    ]);
  });
});

describe('which command publishes which seed type', () => {
  const seed = (kind: string) =>
    ({ slug: kind, content: { kind } }) as unknown as TemplateSeed;

  it('register:templates refuses every type but doc, which sync owns', () => {
    for (const kind of ['slides', 'note', 'form', 'sheet', 'board']) {
      expect(registerRefusal(seed(kind))).toMatch(/sync:templates/);
    }
    expect(registerRefusal(seed('doc'))).toBeNull();
  });

  it('sync points a skipped doc seed at register:templates', () => {
    expect(syncSkipHint(seed('doc'))).toMatch(/register:templates/);
    for (const kind of ['slides', 'form', 'sheet', 'board']) {
      expect(syncSkipHint(seed(kind))).toBe('');
    }
  });
});
