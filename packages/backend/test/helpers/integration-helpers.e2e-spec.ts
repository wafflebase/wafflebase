import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { PrismaService } from '../../src/database/prisma.service';
import {
  assertDisposableTestDatabase,
  clearDatabase,
  devDatabaseNames,
} from './integration-helpers';

// Pure checks, no database: runs in every e2e lane so the guard that keeps
// clearDatabase off the dev DB cannot silently regress. Every refusal passes
// `allowOverride: false`: the default reads ALLOW_DESTRUCTIVE_TEST_DB, so a
// shell that exports it would otherwise make the refusals fail.
describe('assertDisposableTestDatabase', () => {
  const url = (db: string) =>
    `postgresql://wafflebase:wafflebase@localhost:5432/${db}`;
  const protectedNames = ['wafflebase', 'wafflebase_prod_restore'];

  it('refuses an unset DATABASE_URL and says what to do', () => {
    for (const value of [undefined, '']) {
      expect(() =>
        assertDisposableTestDatabase(value, {
          protectedNames,
          allowOverride: false,
        }),
      ).toThrow(/need DATABASE_URL[\s\S]*create database wafflebase_test/);
    }
  });

  it('refuses the dev database names', () => {
    for (const db of protectedNames) {
      expect(() =>
        assertDisposableTestDatabase(url(db), {
          protectedNames,
          allowOverride: false,
        }),
      ).toThrow(`Refusing to run DB e2e suites against "${db}"`);
    }
  });

  it('accepts a scratch database', () => {
    expect(() =>
      assertDisposableTestDatabase(url('wafflebase_test'), { protectedNames }),
    ).not.toThrow();
  });

  it('lets the override through for a named db, never for an unset one', () => {
    expect(() =>
      assertDisposableTestDatabase(url('wafflebase'), {
        protectedNames,
        allowOverride: true,
      }),
    ).not.toThrow();
    expect(() =>
      assertDisposableTestDatabase(undefined, {
        protectedNames,
        allowOverride: true,
      }),
    ).toThrow(/need DATABASE_URL/);
  });
});

describe('devDatabaseNames', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-guard-'));

  it('protects the compose default when there is no .env', () => {
    expect(devDatabaseNames(join(dir, 'missing.env'))).toEqual(['wafflebase']);
  });

  it('adds the database the backend .env points pnpm dev at', () => {
    const envFile = join(dir, '.env');
    writeFileSync(
      envFile,
      'PORT=3000\nDATABASE_URL="postgresql://u:p@localhost:5432/mydev"\n',
    );
    expect(devDatabaseNames(envFile)).toEqual(['wafflebase', 'mydev']);
  });

  // dotenv accepts a shell-style `export` prefix, so `pnpm dev` would run
  // against this database; the guard must protect it too.
  it('reads an `export DATABASE_URL=` line and refuses that database', () => {
    const envFile = join(dir, 'export.env');
    writeFileSync(
      envFile,
      'export DATABASE_URL=postgresql://u:p@localhost:5432/exported\n',
    );
    const protectedNames = devDatabaseNames(envFile);
    expect(protectedNames).toEqual(['wafflebase', 'exported']);
    expect(() =>
      assertDisposableTestDatabase('postgresql://u:p@localhost:5432/exported', {
        protectedNames,
        allowOverride: false,
      }),
    ).toThrow('Refusing to run DB e2e suites against "exported"');
  });
});

// The destructive path itself: clearDatabase must ask the connection which
// database it is on and refuse before the first delete, even for a caller
// that never ran setIntegrationEnvDefaults. A fake client stands in, so no
// database is touched.
describe('clearDatabase', () => {
  const fakeClient = (db: string) => {
    const deleteMany = jest.fn().mockResolvedValue({ count: 0 });
    const model = { deleteMany };
    const client = new Proxy(
      { $queryRaw: jest.fn().mockResolvedValue([{ db }]) },
      {
        get: (target, key) =>
          key in target ? target[key as keyof typeof target] : model,
      },
    );
    return { client: client as unknown as PrismaService, deleteMany };
  };
  const saved = process.env.ALLOW_DESTRUCTIVE_TEST_DB;
  beforeEach(() => delete process.env.ALLOW_DESTRUCTIVE_TEST_DB);
  afterAll(() => {
    if (saved === undefined) delete process.env.ALLOW_DESTRUCTIVE_TEST_DB;
    else process.env.ALLOW_DESTRUCTIVE_TEST_DB = saved;
  });

  it('refuses the dev database before deleting anything', async () => {
    const { client, deleteMany } = fakeClient('wafflebase');
    await expect(clearDatabase(client)).rejects.toThrow(
      'Refusing to run DB e2e suites against "wafflebase"',
    );
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('clears a scratch database', async () => {
    const { client, deleteMany } = fakeClient('wafflebase_test');
    await clearDatabase(client);
    expect(deleteMany).toHaveBeenCalled();
  });
});
