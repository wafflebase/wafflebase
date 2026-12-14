/**
 * Creates a pre-registered OAuth client for the built-in authorization
 * server (docs/design/remote-mcp.md) — for a directory that hands us fixed
 * credentials instead of using CIMD or dynamic registration.
 *
 * The client secret is printed once and only its sha256 is stored.
 *
 *   pnpm --filter @wafflebase/backend oauth:create-client \
 *     --name "Muse" --redirect-uri https://muse.example/callback \
 *     [--redirect-uri ...] [--uri https://muse.example] \
 *     [--logo-uri https://...] [--auth-method client_secret_basic|client_secret_post|none]
 */
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { randomToken, sha256Hex } from '../src/oauth/oauth-crypto';
import { isAcceptableRedirectUri } from '../src/oauth/redirect-uri';

const AUTH_METHODS = ['client_secret_basic', 'client_secret_post', 'none'];

interface Options {
  name?: string;
  redirectUris: string[];
  uri?: string;
  logoUri?: string;
  authMethod: string;
}

function usage(message?: string): never {
  if (message) console.error(`error: ${message}\n`);
  console.error(`Usage:
  pnpm --filter @wafflebase/backend oauth:create-client \\
    --name <name> --redirect-uri <url> [--redirect-uri <url> ...] \\
    [--uri <https url>] [--logo-uri <https url>] \\
    [--auth-method client_secret_basic|client_secret_post|none]

Default auth method: client_secret_basic. "none" creates a public client
(no secret).`);
  process.exit(1);
}

function parseArgs(argv: string[]): Options {
  const opts: Options = { redirectUris: [], authMethod: 'client_secret_basic' };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === '--help' || flag === '-h') usage();
    if (value === undefined) usage(`${flag} needs a value`);
    i++;
    switch (flag) {
      case '--name':
        opts.name = value;
        break;
      case '--redirect-uri':
        opts.redirectUris.push(value);
        break;
      case '--uri':
        opts.uri = value;
        break;
      case '--logo-uri':
        opts.logoUri = value;
        break;
      case '--auth-method':
        opts.authMethod = value;
        break;
      default:
        usage(`unknown flag ${flag}`);
    }
  }
  return opts;
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.name?.trim()) usage('--name is required');
  if (opts.redirectUris.length === 0) usage('--redirect-uri is required');
  for (const uri of opts.redirectUris) {
    if (!isAcceptableRedirectUri(uri)) {
      usage(`redirect URI must be https or http loopback: ${uri}`);
    }
  }
  if (!AUTH_METHODS.includes(opts.authMethod)) {
    usage(`--auth-method must be one of ${AUTH_METHODS.join(', ')}`);
  }

  const confidential = opts.authMethod !== 'none';
  const clientId = randomUUID();
  const secret = confidential ? randomToken('wfcs_') : null;

  const prisma = new PrismaClient();
  try {
    await prisma.oAuthClient.create({
      data: {
        id: clientId,
        kind: 'preregistered',
        name: opts.name!.trim(),
        uri: opts.uri ?? null,
        logoUri: opts.logoUri ?? null,
        redirectUris: opts.redirectUris,
        hashedSecret: secret ? sha256Hex(secret) : null,
        tokenEndpointAuthMethod: opts.authMethod,
      },
    });
  } finally {
    await prisma.$disconnect();
  }

  console.log(`client_id:     ${clientId}`);
  if (secret) {
    console.log(`client_secret: ${secret}`);
    console.log('\nStore the secret now; it is not shown again.');
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
