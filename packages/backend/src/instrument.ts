import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as Sentry from '@sentry/nestjs';
import type { Event } from '@sentry/nestjs';
// Dependency-free on purpose: anything this file imports loads before the SDK
// patches `http`/`express`, so it must not pull either in.
import { logSafeUrl } from './logging/log-safe-url';

/**
 * Sentry initialization, isolated in its own module so `main.ts` can import it
 * as its very first statement.
 *
 * THAT ORDERING IS LOAD-BEARING, not style. The SDK's automatic
 * instrumentation works by patching `http`, `express` and `pg` at the moment
 * they are first required. Anything imported ahead of this file gets the
 * unpatched module and emits no spans — silently, with no error and no
 * missing-configuration warning. If an import sorter ever hoists something
 * above it in `main.ts`, tracing degrades and nothing fails.
 *
 * `SENTRY_DSN` is OPTIONAL and unset by default, and unset means `init` is
 * never called: no handlers installed, no network egress. A deployment that
 * wants error reporting supplies its own DSN, the same way it supplies its own
 * `DATABASE_URL`. Nothing here is specific to wafflebase's own Sentry org.
 */
const dsn = process.env.SENTRY_DSN;

/**
 * Share of transactions sampled for tracing. Not 1.0 — trace quota is the
 * first thing a real deployment exhausts. Anything that is not a number in
 * [0, 1] falls back to the default rather than becoming "sample everything",
 * because that is the direction a typo must not go.
 */
function tracesSampleRate(): number {
  const raw = process.env.SENTRY_TRACES_SAMPLE_RATE;
  if (!raw) return 0.1;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) return 0.1;
  return parsed;
}

/**
 * This package's own version, which is kept in lockstep with the root
 * `package.json` the frontend bakes in as `__APP_VERSION__` — so with neither
 * side configured, both halves still report the SAME release and one deploy's
 * events line up.
 *
 * Without this the release had to be hand-synced with the container image tag
 * on every bump, and a missed bump does not fail: it silently attributes
 * backend errors to the wrong release, or to none at all.
 *
 * Read off disk rather than imported, for two independent reasons. A JSON
 * `import` would pull `package.json` into the TypeScript program, which moves
 * the inferred `rootDir` up a level and makes `nest build` emit `dist/src/...`
 * instead of `dist/...`, breaking every path in the image. A bare `require()`
 * avoids that but trips `@typescript-eslint/no-require-imports`, and the
 * disable comment for it is itself an error under `eslint.arch.config.mjs`,
 * which does not define that rule.
 *
 * `../package.json` resolves to the same file from `dist/` as from `src/` —
 * both sit one level under the package root — and the Dockerfile copies it
 * (`COPY packages/backend/package.json ./packages/backend/`). Anything
 * unexpected degrades to an unset release rather than taking the process down
 * at boot, since this runs before Nest even starts.
 */
function packageVersion(): string | undefined {
  try {
    const raw = readFileSync(join(__dirname, '../package.json'), 'utf8');
    return (JSON.parse(raw) as { version?: string }).version;
  } catch {
    return undefined;
  }
}

/** Empty string is how an unset value arrives from a k8s manifest or a `.env`
 * line with nothing after the `=`, and `??` would let it through. */
function nonEmpty(value: string | undefined): string | undefined {
  return value ? value : undefined;
}

/**
 * A URL, or a `METHOD /path` span or transaction name, with its credentials
 * redacted by the same rules as the access log (`logSafeUrl`), so a share or
 * invite token in the path and a `?token=` in the query come out the same in
 * both places. Sentry hands over absolute URLs, which `logSafeUrl` would read
 * as a path whose first segment is `https:`, so the origin is set aside first.
 * Anything else passes through untouched.
 */
function sentrySafeUrl(value: string): string {
  const absolute = /^([a-z][a-z\d+.-]*:\/\/[^/?#]*)(.*)$/i.exec(value);
  if (absolute) return absolute[1] + String(logSafeUrl(absolute[2] || '/'));
  const named = /^([A-Z]+ )(\/.*)$/.exec(value);
  if (named) return named[1] + keepRouteTemplate(named[2]);
  if (value.startsWith('/')) return String(logSafeUrl(value));
  return value;
}

/**
 * A matched route's transaction is named by its template (`GET /s/:token`),
 * which has the credential's shape but holds none. Keep it when every segment
 * the redaction would blank is a `:param`, so traces still group by route.
 */
function keepRouteTemplate(path: string): string {
  const redacted = String(logSafeUrl(path));
  const before = path.split('/');
  const after = redacted.split('/');
  if (before.length !== after.length) return redacted;
  const onlyTemplates = before.every(
    (segment, i) => segment === after[i] || /^:\w+$/.test(segment),
  );
  return onlyTemplates ? path : redacted;
}

/** A bare query string (with or without its `?`), redacted the same way. */
function sentrySafeQuery(query: string): string {
  return String(logSafeUrl(`/?${query.replace(/^\?/, '')}`)).slice(2);
}

/** Span attributes the HTTP instrumentation fills with a raw URL or path. */
const URL_ATTRIBUTES = [
  'url',
  'http.url',
  'http.target',
  'url.full',
  'url.path',
  'url.query',
];

function scrubAttributes(data: Record<string, unknown> | undefined): void {
  if (!data) return;
  for (const key of URL_ATTRIBUTES) {
    const value = data[key];
    if (typeof value !== 'string') continue;
    data[key] =
      key === 'url.query' ? sentrySafeQuery(value) : sentrySafeUrl(value);
  }
}

/**
 * Strip capability tokens from everything in an event that carries a request
 * URL, and drop the request body, before it leaves the process.
 *
 * `sendDefaultPii: false` does not touch URLs, and several routes put the
 * whole of someone's access in one: `GET /s/:token` and `/s/:token/image`
 * (the share link people paste into chat), `GET /share-links/:token/resolve`,
 * `POST /invites/:token/accept`, `?token=` on file downloads. A 5xx on any of
 * them would otherwise park a live credential in Sentry for everyone with
 * project access. Errors and transactions both carry the URL — the request
 * context, the transaction name when no route matched, span descriptions and
 * attributes, HTTP breadcrumbs — and transactions are sampled
 * (`tracesSampleRate`), so both hooks run this.
 *
 * The body goes entirely: the SDK attaches up to 10 KB of it whatever
 * `sendDefaultPii` says, and it holds document content, such as the answers
 * somebody gives a form (`fields/fill`, or the same call through `/mcp`).
 *
 * Exported for its own tests, for the same reason `logSafeUrl` is.
 */
export function scrubEvent<T extends Event>(event: T): T {
  const request = event.request;
  if (request) {
    delete request.data;
    if (typeof request.url === 'string') {
      request.url = sentrySafeUrl(request.url);
    }
    if (typeof request.query_string === 'string') {
      request.query_string = sentrySafeQuery(request.query_string);
    } else if (request.query_string !== undefined) {
      // The object and pair-list shapes come from integrations this backend
      // does not use; drop them rather than keep a second redaction path.
      delete request.query_string;
    }
  }
  if (typeof event.transaction === 'string') {
    event.transaction = sentrySafeUrl(event.transaction);
  }
  scrubAttributes(event.contexts?.trace?.data);
  for (const span of event.spans ?? []) {
    if (typeof span.description === 'string') {
      span.description = sentrySafeUrl(span.description);
    }
    scrubAttributes(span.data);
  }
  for (const crumb of event.breadcrumbs ?? []) {
    scrubAttributes(crumb.data);
  }
  return event;
}

if (dsn) {
  Sentry.init({
    dsn,
    environment:
      nonEmpty(process.env.SENTRY_ENVIRONMENT) ?? process.env.NODE_ENV,
    // Same string the frontend reports, so one deploy's two halves line up.
    release: nonEmpty(process.env.SENTRY_RELEASE) ?? packageVersion(),
    tracesSampleRate: tracesSampleRate(),
    // Left at the default. It covers neither URLs, whose share and invite
    // tokens `scrubEvent` below strips, nor request bodies, which it drops.
    sendDefaultPii: false,
    beforeSend: scrubEvent,
    beforeSendTransaction: scrubEvent,
  });
}
