import * as Sentry from "@sentry/react";
import { backendOrigin } from "@/api/images";
import { redactCapabilityTokens, redactUrlsInText } from "@/lib/redact-url";

/**
 * Default share of transactions sampled for tracing. Deliberately not 1.0 —
 * a spreadsheet editor emits a lot of navigation and fetch activity, and the
 * trace quota is the first thing a real deployment runs out of. Override per
 * deployment with `VITE_SENTRY_TRACES_SAMPLE_RATE`.
 */
const DEFAULT_TRACES_SAMPLE_RATE = 0.1;

/**
 * Parses `VITE_SENTRY_TRACES_SAMPLE_RATE`, falling back to the default for
 * anything that is not a number in [0, 1]. A typo must not silently become
 * "sample everything" — that is the expensive direction.
 */
function tracesSampleRate(raw: string | undefined): number {
  if (!raw) return DEFAULT_TRACES_SAMPLE_RATE;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    return DEFAULT_TRACES_SAMPLE_RATE;
  }
  return parsed;
}

/**
 * Initializes Sentry, or does nothing at all.
 *
 * `VITE_SENTRY_DSN` is OPTIONAL and empty by default, and empty means the SDK
 * is never initialized: no global handlers, no network request, no headers
 * attached to backend calls. That is the shape `VITE_GA_ID` already has in
 * `vite.config.ts`, for the same reason — a DSN baked in as a default would
 * make every fork and self-host report its users' errors into wafflebase's own
 * Sentry organization, with nothing failing visibly. The value belongs to the
 * deployment that uses it; see `.env.production.example`.
 *
 * Called from `main.tsx` before anything else, so a throw during bootstrap is
 * still captured.
 */
export function initSentry(): void {
  const dsn = import.meta.env.VITE_SENTRY_DSN;
  if (!dsn) return;

  // `backendOrigin()` is the empty string on a same-origin deployment, where
  // there is no separate API host to name. Passing `[""]` would be actively
  // wrong rather than merely useless: Sentry matches these entries as
  // substrings, and every URL contains the empty string, so the SDK would
  // attach `sentry-trace`/`baggage` to requests bound for third-party hosts.
  // Omitting the option falls back to the SDK default — same-origin requests
  // and localhost — which is exactly right for that deployment.
  const origin = backendOrigin();

  // Nothing Sentry does is worth a blank page. `initSentry()` runs at module
  // top level in `main.tsx`, BEFORE `createRoot().render()` — so it is outside
  // the error boundary added in the same file, and earlier than the moment
  // that boundary begins to exist. A throw here (a malformed DSN, an
  // integration touching a browser API that is absent, a version skew after a
  // dependency bump) would therefore stop the app from mounting at all, which
  // is strictly worse than the state before error tracking was added. Swallow
  // it: an app running without reporting beats a reporting tool that bricks
  // the app.
  try {
    initClient(origin, dsn);
  } catch (err) {
    console.error("[sentry] initialization failed; continuing without it", err);
  }
}

function initClient(origin: string, dsn: string): void {
  Sentry.init({
    dsn,
    // Same string the backend reports, so one deploy's frontend and backend
    // events line up. Injected by `vite.config.ts` from the root package.json.
    release: __APP_VERSION__,
    environment:
      import.meta.env.VITE_SENTRY_ENVIRONMENT || import.meta.env.MODE,
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: tracesSampleRate(
      import.meta.env.VITE_SENTRY_TRACES_SAMPLE_RATE
    ),
    // Which outgoing requests carry `sentry-trace`/`baggage`, and so which
    // ones link a browser trace to the backend's. Our own API only: the
    // backend's `enableCors` allow-lists those two headers (`main.ts`), and
    // nobody else's server has been asked to accept them.
    ...(origin ? { tracePropagationTargets: [origin] } : {}),
    // Left at the default. Request bodies on this backend carry document
    // content, so turning PII on needs a policy for those first.
    sendDefaultPii: false,
    // BOTH hooks, and that is the whole point. `beforeSend` runs for error
    // events only; `browserTracingIntegration` two options up emits pageload
    // and navigation TRANSACTIONS, which carry the same URL and go out through
    // `beforeSendTransaction`. Installing one without the other leaves the
    // token on every sampled transaction — and `tracesSampleRate` defaults to
    // 0.1, so that is a normal deployment, not an edge case.
    beforeSend: scrubCapabilityTokens,
    beforeSendTransaction: scrubCapabilityTokens,
    // And a third: interaction (INP) spans, on by default, are sent in an
    // envelope of their own that neither hook above sees. They carry the page's
    // path and the `title`/`aria-label` of what was clicked.
    beforeSendSpan: scrubSpan,
  });
}

/**
 * Span attributes that hold a whole URL or a path. `browserTracingIntegration`
 * sets `http.url` on every `http.client` span and the `url.*` set on the
 * pageload span, and this app deliberately puts the raw share token in a query
 * string — `?token=` on share-scoped image and file requests — so these carry
 * the credential on an ordinary sampled transaction.
 *
 * The bare `url` is in here because the SDK's fetch and XHR instrumentation set
 * it ALONGSIDE `http.url`, holding the URL as the caller passed it. Redacting
 * only the namespaced spelling leaves the raw `?token=` one attribute over on
 * exactly the spans this app's share-scoped image and file requests produce.
 */
const URL_SPAN_ATTRIBUTES = [
  "http.url",
  "url",
  "url.full",
  "url.path",
  "http.fragment",
  "url.fragment",
];

/** The same, for attributes holding a bare `?a=b` query string. */
const QUERY_SPAN_ATTRIBUTES = ["http.query", "url.query"];

/**
 * Redacts a bare query string. `redactCapabilityTokens` parses URLs, so hang
 * it off a root path and take the path back off again.
 *
 * The leading `?` is OPTIONAL on the way in and preserved on the way out: the
 * SDK writes `http.query` with it, while the OpenTelemetry spelling of
 * `url.query` is the bare `token=x`. A value without one used to fall through
 * to the free-text pass, which matches URL-shaped runs and so left
 * `token=<secret>` completely untouched.
 */
function redactQueryString(query: string): string {
  if (!query) return query;
  const leading = query.startsWith("?");
  const bareIn = leading ? query.slice(1) : query;
  const redacted = redactCapabilityTokens(`/?${bareIn}`);
  const mark = redacted.indexOf("?");
  const bare = mark === -1 ? "" : redacted.slice(mark + 1);
  return leading ? `?${bare}` : bare;
}

/**
 * Redacts one span's attribute bag: the URL- and query-shaped attributes by
 * name, then any URL inside the rest.
 *
 * Shared by `event.spans[]` and `event.contexts.trace.data`, which is where the
 * ROOT span's attributes land — a pageload or navigation transaction has no
 * entry in `spans` for itself, so scrubbing only the children misses the one
 * span every sampled transaction carries.
 */
function redactSpanAttributes(data: Record<string, unknown>): void {
  for (const key of URL_SPAN_ATTRIBUTES) {
    const value = data[key];
    if (typeof value === "string") data[key] = redactCapabilityTokens(value);
  }
  for (const key of QUERY_SPAN_ATTRIBUTES) {
    const value = data[key];
    if (typeof value === "string") data[key] = redactQueryString(value);
  }
  // Then every string, whatever its name. The SDK puts URLs under names the
  // lists above do not have: `lcp.url` is the page's largest image, which on a
  // share link is a `?token=` URL.
  for (const [key, value] of Object.entries(data)) {
    if (typeof value === "string") data[key] = redactUrlsInText(value);
  }
}

/** The SDK's own type, which `@sentry/react` does not re-export by name. */
type SpanJSON = NonNullable<Sentry.Event["spans"]>[number];

/**
 * Redacts one span, in place. Exported for the tests, like
 * `scrubCapabilityTokens`.
 */
export function scrubSpan(span: SpanJSON): SpanJSON {
  if (typeof span.description === "string") {
    span.description = redactUrlsInText(span.description);
  }
  if (span.data) redactSpanAttributes(span.data);
  return span;
}

/**
 * Strips share/invite/template tokens out of every event before it is sent.
 *
 * `sendDefaultPii: false` does NOT cover this — it governs IPs, cookies and
 * session data, while the browser SDK attaches `location.href` (and a
 * `Referer` taken from `document.referrer`) unconditionally. On a deployment
 * with a DSN set, every event raised while a user is on `/shared/<token>`
 * therefore hands that token, which is the whole credential, to a third party
 * that retains and indexes it.
 *
 * Applied at the send hooks rather than at each capture site, so it covers
 * what the SDK sends on its own — global handlers, breadcrumbs, navigation
 * transactions — not just the places this codebase calls `captureException`.
 *
 * Exported for the tests: the hooks are where this has to be right, and
 * testing only the pure helper would prove nothing about which fields are
 * actually reached.
 */
export function scrubCapabilityTokens<T extends Sentry.Event>(event: T): T {
  if (event.request?.url) {
    event.request.url = redactCapabilityTokens(event.request.url);
  }

  // `Referer` is filled from `document.referrer`, so navigating from a share
  // link to anywhere else carries the token into the NEXT page's events.
  // Header names arrive in whatever case the SDK used, so match loosely.
  const headers = event.request?.headers;
  if (headers) {
    for (const name of Object.keys(headers)) {
      if (name.toLowerCase() === "referer" || name.toLowerCase() === "referrer") {
        headers[name] = redactCapabilityTokens(headers[name]);
      }
    }
  }

  // The route. For `/shared/:token` this is the raw path, and on a transaction
  // event it is the transaction's NAME — the thing the Sentry UI groups by.
  if (event.transaction) {
    event.transaction = redactCapabilityTokens(event.transaction);
  }

  for (const crumb of event.breadcrumbs ?? []) {
    // `navigation` crumbs carry `from`/`to`, `fetch`/`xhr` carry `url`.
    for (const key of ["url", "from", "to"]) {
      const value = crumb.data?.[key];
      if (typeof value === "string") {
        crumb.data![key] = redactCapabilityTokens(value);
      }
    }

    // Console instrumentation records the joined `message` AND the raw
    // argument array beside it: `{ message: safeJoin(args, " "), data: {
    // arguments: args, logger: "console" } }`. Both carry whatever a
    // `console.error`/`console.warn` was handed, and several of this app's URLs
    // carry a capability as `?token=` — `fileUrl()` in `api/files.ts`, the
    // share-link image resolver in `spreadsheet/image-cache.ts`. So either
    // field alone ships the token with the next event, and `message` is the one
    // the Sentry UI actually displays. Every crumb's message goes through the
    // same scan: a `navigation` or `ui.click` message costs nothing to check
    // and there is no reason to trust it either.
    if (typeof crumb.message === "string") {
      crumb.message = redactUrlsInText(crumb.message);
    }

    const args = crumb.data?.arguments;
    if (Array.isArray(args)) {
      crumb.data!.arguments = redactValue(args, MAX_DEPTH);
    }
  }

  // The child spans of a transaction, and the half the transaction NAME does
  // not cover. A share-scoped image (`?token=`) or file download becomes a
  // `resource`/`http.client` span whose description IS the URL and whose
  // attributes repeat it, and those ride out through `beforeSendTransaction`
  // on every sampled transaction — the same leak as `event.transaction`, one
  // field over.
  for (const span of event.spans ?? []) scrubSpan(span);

  // The ROOT span of a transaction, which is not in `spans` at all: its
  // attributes are serialized into the trace context instead. On a pageload
  // transaction that bag holds the `url.*` set for `location.href`.
  const trace = event.contexts?.trace;
  if (trace?.data) redactSpanAttributes(trace.data);

  // A rejection with a plain object is attached here in serialized form.
  if (event.extra) redactValue(event.extra, MAX_DEPTH);

  // The free-text fields. A thrown `Error` whose message quotes the URL it was
  // given — `Failed to fetch /images/x?token=y` — reaches Sentry as
  // `exception.values[].value`, and `captureMessage` as `event.message`;
  // neither is a URL field, so each URL-shaped run inside is redacted.
  if (typeof event.message === "string") {
    const redacted = redactUrlsInText(event.message);
    // Only on a change: `message` may be a ParameterizedString carrying
    // template properties a plain reassignment would drop.
    if (redacted !== event.message) event.message = redacted;
  }
  for (const value of event.exception?.values ?? []) {
    if (typeof value.value === "string") {
      value.value = redactUrlsInText(value.value);
    }
    // An uncaught error with no stack gets one synthetic frame, and the SDK
    // names its file after `location.href` when the browser gave none. Code
    // inline in the page has the page's URL as its file too.
    for (const frame of value.stacktrace?.frames ?? []) {
      if (frame.filename) frame.filename = redactUrlsInText(frame.filename);
      if (frame.abs_path) frame.abs_path = redactUrlsInText(frame.abs_path);
    }
  }

  return event;
}

/**
 * How deep the console-argument walk goes. The SDK runs `normalizeEvent` over
 * every breadcrumb's `data` BEFORE `beforeSend` (`@sentry/core`'s
 * `prepareEvent`), so what arrives here is a plain clone at `normalizeDepth`
 * 3 — an `Error` argument has already become `{ message, name, stack }`, and
 * anything below that depth is already the literal string `"[Object]"`. One
 * level of slack over that, and the cap is also what makes the walk safe on a
 * structure the normalizer did not in fact flatten.
 */
const MAX_DEPTH = 4;

/**
 * Redacts one console argument, or `event.extra`, in place, down to `MAX_DEPTH`.
 *
 * Every string reachable within that depth is rewritten — including the
 * elements of an array argument, which normalization leaves as strings: Sentry's
 * `normalize()` returns primitives early, before it ever looks at the depth it
 * has reached, so `console.error("failed", [url])` arrives here with the URL
 * intact at depth 1. Non-strings are returned as they came: serializing
 * arbitrary values inside a send hook is not this function's job, and the SDK's
 * own normalizer has already decided what of them survives.
 *
 * There is no budget on breadth. One that passed over-budget entries through
 * would fail open — the argument holding the token is as likely to be the
 * seventeenth as the first — and the normalizer has already bounded how much
 * there is to walk (`normalizeMaxBreadth`), so the cost here is one scan of
 * data that is about to be JSON-serialized anyway.
 */
function redactValue(value: unknown, depth: number): unknown {
  if (typeof value === "string") return redactUrlsInText(value);
  if (value === null || typeof value !== "object" || depth <= 0) return value;

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      value[i] = redactValue(value[i], depth - 1);
    }
    return value;
  }

  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    record[key] = redactValue(record[key], depth - 1);
  }
  return record;
}
