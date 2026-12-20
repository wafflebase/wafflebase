# Share links on share.wafflebase.io — lessons

- The cluster's AWS Load Balancer Controller is v2.5.2, which has no ALB URL
  rewrite (`transforms` arrived in v2.14), so the host-to-path mapping lives
  in the backend rather than the ingress.
- A rewrite in `app.use` changes `req.url`, which the access log reads, but
  Sentry's HTTP instrumentation records the original `/<token>` path. Redact
  the root-level shape too, not only `/s/<token>`.

## Self-review

- Round 1: correctness, test-adequacy, blast-radius, security blocked.
  Fixed all four: ignore a share host equal to the API/frontend host,
  match the raw `Host` header (port-aware) instead of `req.hostname`
  (which trusts `X-Forwarded-Host`), and make the 404 test hit routes the
  app really serves.
- Lesson: in Express, `req.hostname` is proxy-influenced; gate on
  `req.headers.host` when the host decides what is reachable.
- Round 2: correctness re-raised round 1's same-host finding (its own
  verifier refuted it as already guarded in `shareLinkBase`); disputed in
  a rebuttal. Also fixed its minor/nit: the share host now accepts only a
  UUID token, case-insensitively, so `/health` and `/favicon.ico` 404.
- Round 3: blast-radius (same-host guard trusted `publicApiUrl()`'s
  localhost fallback) and security (a `Host`-keyed gate is no boundary).
  Both right, and one change fixes both: the middleware now only rewrites
  token paths and passes everything else through, so the share host is an
  alias, the guard is gone, and a misconfiguration cannot 404 the API.
- Lesson: don't build a "wall" on a client-controlled header. If the
  feature only needs an extra route, add the route and let the rest pass.

## Code review (high, PR #1314)

- pino-std-serializers logs `req.originalUrl`, so the access log never saw
  the rewritten `/s/` path; three comments said it did. The root UUID rule
  was what redacted it all along. Fixed the comments.
- Shared the token shape (`share-token.ts`) between rewrite and redaction;
  card `og:url` uses the share host only for token-shaped tokens; Host
  matching ignores a trailing dot and either default port; frontend skips
  a share URL equal to its own origin; publish workflow checks https and
  prints the value.
- Lesson: before writing "the log sees X", read the serializer — Express
  middleware rewriting `req.url` leaves `originalUrl` untouched.
