import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { PrismaService } from 'src/database/prisma.service';

export const TEST_ENCRYPTION_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
export const TEST_JWT_SECRET = 'test-jwt-secret';

const runDbIntegrationTests = process.env.RUN_DB_INTEGRATION_TESTS === 'true';
export const describeDb = runDbIntegrationTests ? describe : describe.skip;

export function parseDatabaseUrl(databaseUrl: string) {
  const url = new URL(databaseUrl);
  return {
    host: url.hostname,
    port: Number(url.port || 5432),
    database: url.pathname.replace(/^\//, ''),
    username: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
  };
}

/** Set to `1` to let e2e suites wipe a database the guard would refuse. */
export const ALLOW_DESTRUCTIVE_TEST_DB_ENV = 'ALLOW_DESTRUCTIVE_TEST_DB';

const SCRATCH_DB_HELP = [
  'Point DATABASE_URL at a scratch database. For example:',
  "  docker exec wafflebase-postgres-1 psql -U wafflebase -d postgres -c 'create database wafflebase_test'",
  '  export DATABASE_URL=postgresql://wafflebase:wafflebase@localhost:5432/wafflebase_test',
  '  pnpm --filter @wafflebase/backend exec prisma migrate deploy',
  `(${ALLOW_DESTRUCTIVE_TEST_DB_ENV}=1 overrides the name check for a throwaway server.)`,
].join('\n');

/**
 * Names of databases that hold someone's real data: the docker-compose
 * default and whatever `packages/backend/.env` points `pnpm dev` at.
 */
export function devDatabaseNames(
  envFile = join(__dirname, '..', '..', '.env'),
): string[] {
  const names = new Set(['wafflebase']);
  let text = '';
  try {
    text = readFileSync(envFile, 'utf8');
  } catch {
    // No .env (CI, fresh clone): only the compose default is protected.
  }
  const match = /^\s*(?:export\s+)?DATABASE_URL\s*=\s*["']?([^"'\s#]+)/m.exec(
    text,
  );
  if (match) {
    try {
      names.add(parseDatabaseUrl(match[1]).database);
    } catch {
      // Unparsable value: nothing more to protect.
    }
  }
  return [...names];
}

/**
 * Throws unless `databaseUrl` names a database the e2e suites may wipe.
 * `clearDatabase` deletes every row, so the dev database is off limits.
 */
export function assertDisposableTestDatabase(
  databaseUrl: string | undefined,
  options: { protectedNames?: string[]; allowOverride?: boolean } = {},
): void {
  const {
    protectedNames = devDatabaseNames(),
    allowOverride = process.env[ALLOW_DESTRUCTIVE_TEST_DB_ENV] === '1',
  } = options;
  if (!databaseUrl) {
    throw new Error(
      'DB e2e suites need DATABASE_URL, and there is no default because ' +
        'clearDatabase deletes every row.\n' +
        SCRATCH_DB_HELP,
    );
  }
  if (allowOverride) return;
  let database: string;
  try {
    database = parseDatabaseUrl(databaseUrl).database;
  } catch {
    throw new Error(`DATABASE_URL is not a valid URL.\n${SCRATCH_DB_HELP}`);
  }
  if (protectedNames.includes(database)) {
    throw new Error(
      `Refusing to run DB e2e suites against "${database}": that is the ` +
        'dev database, and clearDatabase deletes every row.\n' +
        SCRATCH_DB_HELP,
    );
  }
}

export async function clearDatabase(prisma: PrismaService) {
  // Check the database this client is actually connected to, so a caller
  // that skipped setIntegrationEnvDefaults is still protected.
  const [{ db }] = await prisma.$queryRaw<{ db: string }[]>`
    SELECT current_database() AS db`;
  assertDisposableTestDatabase(`postgresql://localhost/${db}`);
  await prisma.chatChannel.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.apiKey.deleteMany();
  await prisma.shareLink.deleteMany();
  await prisma.lakehouseSource.deleteMany();
  await prisma.dataSource.deleteMany();
  await prisma.bigQuerySource.deleteMany();
  await prisma.document.deleteMany();
  await prisma.workspaceInvite.deleteMany();
  await prisma.workspaceMember.deleteMany();
  await prisma.workspace.deleteMany();
  await prisma.user.deleteMany();
  await prisma.auditLog.deleteMany();
}

// Two workspaces created in the same millisecond would collide on the unique
// slug, which several suites do in one `beforeEach`. Uniqueness has to come
// from something finer than the clock.
let workspaceSeq = 0;

/**
 * A workspace with chat on, so a chat suite needs no setup step for it. A
 * real one starts with it off (`chatEnabled` defaults to false); a test of
 * that state updates the row.
 */
export async function createWorkspace(
  prisma: PrismaService,
  userId: number,
  name = 'test-workspace',
) {
  workspaceSeq += 1;
  const slug = `${name}-${Date.now()}-${workspaceSeq}-${randomUUID().slice(0, 8)}`;
  const workspace = await prisma.workspace.create({
    data: { name, slug, chatEnabled: true },
  });
  await prisma.workspaceMember.create({
    data: { workspaceId: workspace.id, userId, role: 'owner' },
  });
  return workspace;
}

export function createUserFactory(prisma: PrismaService, prefix = 'test') {
  let seq = 0;
  return () => {
    seq += 1;
    return prisma.user.create({
      data: {
        authProvider: 'github',
        username: `${prefix}-user-${seq}`,
        email: `${prefix}-user-${seq}@example.com`,
      },
    });
  };
}

export function setIntegrationEnvDefaults() {
  process.env.DATASOURCE_ENCRYPTION_KEY ??= TEST_ENCRYPTION_KEY;
  assertDisposableTestDatabase(process.env.DATABASE_URL);
}

/**
 * Mirrors the production `main.ts` bootstrap pipeline so e2e suites
 * exercise the same validation contract that real traffic hits. If
 * this drifts from `main.ts`, integration coverage starts lying.
 */
export function applyGlobalBootstrap(app: INestApplication) {
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );
}

export function setAuthEnvDefaults() {
  process.env.JWT_SECRET ??= TEST_JWT_SECRET;
  process.env.FRONTEND_URL ??= 'http://localhost:5173';
  process.env.GITHUB_CLIENT_ID ??= 'test-client-id';
  process.env.GITHUB_CLIENT_SECRET ??= 'test-client-secret';
  process.env.GITHUB_CALLBACK_URL ??=
    'http://localhost:3000/auth/github/callback';
}
