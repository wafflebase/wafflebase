import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  assertDisposableTestDatabase,
  devDatabaseNames,
} from './integration-helpers';

// Pure checks, no database: runs in every e2e lane so the guard that keeps
// clearDatabase off the dev DB cannot silently regress.
describe('assertDisposableTestDatabase', () => {
  const url = (db: string) =>
    `postgresql://wafflebase:wafflebase@localhost:5432/${db}`;
  const protectedNames = ['wafflebase', 'wafflebase_prod_restore'];

  it('refuses an unset DATABASE_URL and says what to do', () => {
    for (const value of [undefined, '']) {
      expect(() =>
        assertDisposableTestDatabase(value, { protectedNames }),
      ).toThrow(/need DATABASE_URL[\s\S]*create database wafflebase_test/);
    }
  });

  it('refuses the dev database names', () => {
    for (const db of protectedNames) {
      expect(() =>
        assertDisposableTestDatabase(url(db), { protectedNames }),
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
});
