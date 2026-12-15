/**
 * Prints one `REVIEW_LOGIN_ACCOUNTS` entry for the reviewer-only email +
 * password sign-in (docs/design/remote-mcp.md § Reviewer sign-in).
 *
 *   pnpm --filter @wafflebase/backend review-login:hash reviewer@example.com [--days N]
 *
 * The entry expires at the end of the UTC day `N` days from today (default
 * 14, at most 31 — the server ignores anything further out).
 *
 * The password is read from stdin: typed without echo (and asked twice) on a
 * terminal, or piped (`printf %s "$PW" | pnpm … review-login:hash <email>`),
 * in which case one trailing newline is dropped. It never appears in argv,
 * so it stays out of shell history and `ps`.
 *
 * Join several entries with `;`.
 */
import {
  hashReviewEntry,
  REVIEW_MAX_DAYS,
  reviewExpiryDate,
  REVIEW_MAX_PASSWORD_LENGTH,
} from '../src/auth/review-login';

const DEFAULT_DAYS = 14;

function usage(message?: string): never {
  if (message) console.error(`error: ${message}\n`);
  console.error(`Usage:
  pnpm --filter @wafflebase/backend review-login:hash <email> [--days N]

Reads the password from stdin (hidden on a terminal, or piped) and prints
  <email>=scrypt$<salt>$<hash>@<YYYY-MM-DD>
for REVIEW_LOGIN_ACCOUNTS, expiring at the end of that UTC day: N days from
today (default ${DEFAULT_DAYS}, 1..${REVIEW_MAX_DAYS}). Join entries with ';'.`);
  process.exit(1);
}

/** Read one line from a TTY without echoing it. */
function readHidden(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    process.stderr.write(prompt);
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stderr.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u0003') {
          stdin.setRawMode(false);
          process.stderr.write('\n');
          reject(new Error('cancelled'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          value = value.slice(0, -1);
        } else {
          value += ch;
        }
      }
    };
    stdin.on('data', onData);
  });
}

async function readPiped(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks)
    .toString('utf8')
    .replace(/\r?\n$/, '');
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2).filter((arg) => arg !== '--');
  if (argv.includes('--help') || argv.includes('-h')) usage();
  let days = DEFAULT_DAYS;
  const args: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--days') {
      const value = argv[++i];
      days = Number(value);
      if (
        !value ||
        !Number.isInteger(days) ||
        days < 1 ||
        days > REVIEW_MAX_DAYS
      ) {
        usage(`--days must be an integer from 1 to ${REVIEW_MAX_DAYS}`);
      }
    } else {
      args.push(argv[i]);
    }
  }
  if (args.length !== 1) usage();
  const email = args[0].trim();
  if (!/^[^\s@=;]+@[^\s@=;]+$/.test(email)) usage(`not an email: ${email}`);

  let password: string;
  if (process.stdin.isTTY) {
    password = await readHidden('Password: ');
    const again = await readHidden('Repeat password: ');
    if (password !== again) usage('passwords do not match');
  } else {
    password = await readPiped();
  }
  if (password.length < 12) usage('use a password of at least 12 characters');
  // The login endpoint refuses anything longer before hashing, so an entry
  // made from it could never sign in.
  if (password.length > REVIEW_MAX_PASSWORD_LENGTH) {
    usage(`use a password of at most ${REVIEW_MAX_PASSWORD_LENGTH} characters`);
  }

  console.log(await hashReviewEntry(email, password, reviewExpiryDate(days)));
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
