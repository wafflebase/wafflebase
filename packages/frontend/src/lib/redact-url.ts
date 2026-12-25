/**
 * Removing capability tokens from URLs before they leave the browser.
 *
 * Several of this app's URLs *are* credentials: `/shared/:token` and
 * `/invite/:token` grant access to anyone holding them, and an `unlisted`
 * template id is 122 bits of capability for the same reason
 * (`docs/design/sharing.md`, `docs/design/template-gallery.md`). Sentry's
 * browser SDK attaches `location.href` to every event it sends, and
 * `sendDefaultPii: false` does not touch it — that option governs IPs,
 * cookies and headers. So without this, opening a share link and hitting any
 * error mails the share token to a third party, where it is retained and
 * searchable.
 *
 * No imports and no side effects, because `sentry.ts` runs it inside
 * `beforeSend` on every event. It reads the page's host and the router's
 * basename, only to tell the sheet editor's `/s/:id` from a share link.
 */

/**
 * Replaces the segment AFTER each of these with a placeholder.
 *
 * Both the page routes and the API routes that take the same credential:
 * accepting `/invite/<token>` calls `/invites/<token>/accept`, and opening
 * `/t/<id>` calls `/templates/<id>`, so listing only the page route ships the
 * token in the fetch breadcrumb instead. An entry with a slash needs both
 * segments, for a word too common to match alone.
 *
 * A prefix covers everything under it, so a few ids that grant nothing go too
 * (`/workspaces/:id/invites/:inviteId`, `/admin/templates/reports`). That
 * costs a word in a report; a rule narrow enough to keep them would miss the
 * next route added beside `/accept`.
 *
 * Compared case-INSENSITIVELY. React Router matches paths case-insensitively
 * by default, so `/Shared/<token>` renders the share route and works; a
 * case-sensitive check here would render it and still ship the token.
 */
const CAPABILITY_PREFIXES = [
  "shared",
  "invite",
  "invites",
  "t",
  "templates",
  // A form's respond link: "anyone with the link" can read and answer it.
  "r",
  "public/forms",
  // The phone's push token. Not access, but a stable id for one device.
  "push/devices",
];

/**
 * A share token at the ROOT of a host, which is how `VITE_SHARE_LINK_URL` links
 * look: `https://<share host>/<token>`. There is no prefix to match, so this
 * goes by the token's shape (a UUID, as in the backend's `share-token.ts`). No
 * page route starts with one. The end is open so that a link followed by
 * punctuation in prose still matches. In prose the text before the first slash
 * is not seen, so `documents/<uuid>` goes too: it cannot be told apart from a
 * share link written without its scheme.
 */
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const SHARE_TOKEN = new RegExp(`^${UUID}`, "i");

/** Query parameters that carry a capability rather than a preference. */
const CAPABILITY_PARAMS = ["token", "confirm", "state", "code"];

/**
 * Query parameters that carry what someone typed: the documents list's title
 * search (`q`) and chat's message search (`search`, which the quick switcher
 * opens; docs/design/quick-switcher.md). Not credentials, but private text
 * that analytics and error reports have no use for.
 */
const TYPED_PARAMS = ["q", "search"];

const REDACTED_PARAMS = [...CAPABILITY_PARAMS, ...TYPED_PARAMS];

// Underscores rather than brackets: `URLSearchParams.set` percent-encodes
// `[` and `]`, which would put `%5Bredacted%5D` in front of whoever reads the
// event. Still unmistakably not a token.
const PLACEHOLDER = "__redacted__";

/** `%73hared` is `shared`. Undecodable input is compared as it arrived. */
function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Whether the segment after `/s/` belongs to a share link rather than to the
 * sheet editor. The caller has already checked that it is shaped like a token.
 *
 * `/s/` means two things. On the backend `/s/<token>` is the share link people
 * paste into chat; on the app's own origin `/s/<id>` is the sheet editor, whose
 * id grants nothing and says where an error happened. `shareLinkUrl` never hands
 * out a link that looks like the app's route, so everything else is a share
 * link. The app's route is `/s/` right after the router's basename; a path with
 * no host may also come without the basename, as `useLocation()` gives it.
 */
function isShareLinkRoute(
  host: string | null,
  before: readonly string[]
): boolean {
  if (host === null && before.length === 0) return false;
  if (host !== null && host !== globalThis.location?.host) return true;
  const base = (import.meta.env.VITE_FRONTEND_BASENAME ?? "")
    .toLowerCase()
    .split("/")
    .filter(Boolean);
  return base.join("/") !== before.join("/");
}

/**
 * How many URLs-inside-URLs are followed before the value is replaced whole.
 * Real ones nest once or twice; without a limit a repetitive string overflows
 * the stack, and a throw inside `beforeSend` loses the event.
 */
const MAX_NESTING = 5;

/**
 * Returns `url` with any capability token replaced.
 *
 * Unparseable input is returned unchanged rather than dropped: a malformed URL
 * is not evidence of a token, and losing the field entirely would cost more
 * debugging than it buys. Relative URLs are handled — Sentry breadcrumbs carry
 * those — by parsing against a throwaway base and re-emitting only what came
 * in.
 */
export function redactCapabilityTokens(url: string): string {
  return redactNested(url, 0);
}

/**
 * `afterHost` marks a path cut out of prose right after a word, as in
 * `api.example/s/<token>`: whatever host that names, it is not the app's own
 * relative route.
 */
function redactNested(url: string, depth: number, afterHost = false): string {
  if (!url) return url;
  if (depth > MAX_NESTING) return PLACEHOLDER;

  let parsed: URL;
  const relative = !/^[a-z][a-z0-9+.-]*:/i.test(url);
  try {
    parsed = new URL(url, relative ? "http://redact.invalid" : undefined);
  } catch {
    return url;
  }

  const segments = parsed.pathname.split("/");
  // Empty segments are skipped, so a doubled slash does not hide a token.
  const filled = segments.flatMap((segment, i) => (segment ? [i] : []));
  // Compared against the names as they ARRIVED, never against `segments`, which
  // this loop writes to: in `/t/shared/<token>`, redacting `shared` must not
  // stop it from marking the token after it.
  // `//host/path` parses as relative here but names a host all the same.
  const isPath = relative && !url.startsWith("//");
  const host = isPath ? (afterHost ? "" : null) : parsed.host;
  const names = filled.map((i) => decodeSegment(segments[i]).toLowerCase());
  filled.forEach((segmentIndex, k) => {
    const previous = names[k - 1];
    const isCapability =
      k === 0
        ? SHARE_TOKEN.test(names[0])
        : CAPABILITY_PREFIXES.includes(previous) ||
          CAPABILITY_PREFIXES.includes(`${names[k - 2]}/${previous}`) ||
          (previous === "s" &&
            SHARE_TOKEN.test(names[k]) &&
            isShareLinkRoute(host, names.slice(0, k - 1)));
    if (isCapability) segments[segmentIndex] = PLACEHOLDER;
  });
  parsed.pathname = segments.join("/");

  for (const [name, value] of [...parsed.searchParams]) {
    if (REDACTED_PARAMS.includes(name.toLowerCase())) {
      parsed.searchParams.set(name, PLACEHOLDER);
    } else if (/^(?:https?:\/\/|\/)/i.test(value)) {
      // A URL carried as a value holds the same capability as the URL itself:
      // sign-in lands an invite or template link through
      // `/login?returnTo=/invite/<token>`, and removing a chat link preview
      // sends the whole link as `/unfurls?url=https://…`.
      const nested = redactNested(value, depth + 1);
      if (nested.includes(PLACEHOLDER)) parsed.searchParams.set(name, nested);
    }
  }

  if (!relative) return parsed.toString();
  // A protocol-relative reference names a host of its own, so dropping it would
  // rewrite `//host/shared/tok` as a path on this origin. Keep it.
  const authority = url.startsWith("//") ? `//${parsed.host}` : "";
  // Rebuild rather than slicing off the throwaway origin, so a pathname that
  // happens to contain the host string is not mangled.
  return `${authority}${parsed.pathname}${parsed.search}${parsed.hash}`;
}

/**
 * URL-shaped spans inside free text: an absolute `http(s)://…`, or a path
 * beginning at a `/`. Stops at whitespace and at the characters that normally
 * close a URL in prose or in serialized output — quotes, angle brackets,
 * brackets, parentheses, commas — so `(/shared/abc)` yields `/shared/abc`.
 *
 * A backslash is deliberately INSIDE the span rather than a delimiter. Any
 * serializer that escapes forward slashes (PHP's `json_encode` by default, log
 * pipelines that re-escape an already-JSON string) writes a share link as
 * `\/shared\/tok`; treating `\` as the end of a span would cut that into
 * `\/shared` and `\/tok`, neither of which is a prefix followed by a token, and
 * the capability would ship unredacted. `unescapeSlashes` below undoes the
 * escaping before parsing, since `new URL()` reads `\` as an authority
 * delimiter.
 */
const URL_SPAN = /https?:\/\/[^\s"'`<>()[\]{},]*|[/\\][^\s"'`<>()[\]{},]+/gi;

/**
 * Whether a span could possibly hold a capability at all — built from the
 * lists above so it cannot drift from them. `%` counts because a prefix or a
 * parameter name may arrive percent-encoded (`/%73hared/…`), which only
 * `redactCapabilityTokens`'s decode step resolves.
 *
 * This is what the span budget below is spent on. Without it, the budget was
 * consumed by every `/` in the text — `2026/11/25`, `1/2`, `src/lib/x.ts` are
 * all spans — so a line with a few dates ahead of the URL exhausted it before
 * reaching the token.
 */
const CAPABILITY_HINT = new RegExp(
  `%|[\\\\/](?:${[...CAPABILITY_PREFIXES, "s"]
    .join("|")
    .replace(/\//g, "[\\\\/]+")})[\\\\/]|[\\\\/]${UUID}|[?&](?:${REDACTED_PARAMS.join(
    "|"
  )})=|=https?:`,
  "i"
);

/**
 * How many capability-shaped spans are parsed before the rest are replaced
 * wholesale. Free text is not a URL, so there is a ceiling on the work this
 * does; it sits far above any real log line and exists so a megabyte of
 * accidentally-stringified state cannot make `beforeSend` the slow part of an
 * error path.
 */
const MAX_SPANS = 256;

/** `\/shared\/tok` → `/shared/tok`. See `URL_SPAN`. */
function unescapeSlashes(span: string): string {
  return span.replace(/\\\//g, "/");
}

/**
 * Returns `text` with any capability token inside a URL-shaped span replaced.
 *
 * `redactCapabilityTokens` above is a URL function: it parses its WHOLE input,
 * so handing it `"load failed: /documents/x/file?token=t"` comes back with the
 * prose percent-encoded. This finds the URL-ish parts and rewrites only those.
 *
 * A span is substituted only when its redaction actually changed something.
 * Otherwise an ordinary `/w/jiyu` in a log line would still be rewritten — by
 * `new URL()` normalization rather than by us — which is noise in the one
 * field a human reads to understand the error.
 *
 * There is no ceiling on the length of the text: a long string is scanned like
 * any other, and only the number of capability-shaped spans that get PARSED is
 * bounded. Past that bound a span is replaced in full rather than passed
 * through, so exhausting the budget costs context and never a token — the
 * length cap this used to have failed the other way, returning a megabyte of
 * stringified state with its tokens intact.
 */
export function redactUrlsInText(text: string): string {
  if (!text) return text;
  if (!text.includes("/")) return text;

  let spans = 0;
  return text.replace(URL_SPAN, (span, offset: number) => {
    if (!CAPABILITY_HINT.test(span)) return span;
    if (spans >= MAX_SPANS) return PLACEHOLDER;
    spans += 1;
    const escaped = span.includes("\\/");
    const redacted = redactNested(
      escaped ? unescapeSlashes(span) : span,
      0,
      /[\w-]/.test(text.charAt(offset - 1))
    );
    if (!redacted.includes(PLACEHOLDER)) return span;
    // Put the escaping back, so a redacted span still reads like the
    // serialized form it came out of.
    return escaped ? redacted.replace(/\//g, "\\/") : redacted;
  });
}
