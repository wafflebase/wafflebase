---
title: share-link-previews
target-version: 0.6.28
---

# Share link previews

## Summary

Pasting a Wafflebase share link into Facebook, Slack, X, KakaoTalk,
Discord, LinkedIn or iMessage should unfurl into a card with the
document's title, a one-line description and its thumbnail. Today it
unfurls into nothing.

The frontend is a static SPA (GitHub Pages on wafflebase.io; any static
host on a self-hosted install). `GET /shared/:token` has no file behind
it, so the host answers `404` with `public/404.html`, the
spa-github-pages redirect, and the SPA renders the document from
JavaScript. Link-preview crawlers do not run JavaScript, and a static host
cannot vary its HTML per token, so no crawler ever sees a document title.

The backend already resolves share tokens and already stores a preview
image for every document ([document-thumbnails.md](document-thumbnails.md)).
This design adds one backend route that turns a token into a card, and
makes the Share dialog hand out that route's URL.

### Goals

- A share link copied from the Share dialog (Copy, QR code, native share
  sheet) unfurls with the document's title, a type-specific description
  and its `lg` thumbnail, or the site's `og-image.png` when it has none.
- A person who clicks the link lands on the same `/shared/:token` page as
  today, with one extra redirect and no visible intermediate page.
- An invalid, revoked, expired or trashed link unfurls into a generic
  Wafflebase card of exactly the same shape, never the title or the
  thumbnail, and the route answers no question about a token that
  `POST /share-links/resolve` does not already answer at the same rate.
- No new required environment variable. Self-hosted installs get previews
  from the same frontend build and backend image.
- `/shared/:token` links already handed out keep working.

### Non-Goals

- Previews for links to workspace documents (`/w/...`), invites, chat
  messages or templates. Those need a signed-in viewer, so there is
  nothing to show a crawler.
- Server-side rendering of the SPA, or a CDN/edge function in front of
  GitHub Pages. Either would tie previews to one hosting product.
- Rendering a preview image on the server. Thumbnails and share cards
  stay client-generated; a document with no card gets the fallback image.
- Making old `/shared/:token` links unfurl. The static host cannot do it;
  only newly copied links get cards.

## Proposal Details

### The shape: a backend route that sits in front of `/shared/`

```
Share dialog ── copies ──▶ https://api.example.com/s/<token>
                                     │
             ┌───────────────────────┴───────────────────────┐
     browser UA (Mozilla/…,                           crawler UA, or a
     no crawler token)                                non-browser UA
             │                                                │
   302 → <FRONTEND_URL>/shared/<token>        200 text/html with og:/twitter:
             │                                tags + link + location.replace
             ▼                                                │
   SPA renders the document          og:image → /s/<token>/image (thumbnail)
                                                 or <FRONTEND_URL>/og-image.png
```

`share-link-preview.controller.ts` in the share-link module adds two
routes. Neither takes a JWT; both live under the global throttler bucket.

#### `GET /s/:token`

1. Every response carries `Cache-Control: no-store`, `Vary: User-Agent`,
   `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex, nofollow`.
2. A request whose `User-Agent` looks like a browser and does not match a
   known preview crawler gets `302` to `<FRONTEND_URL>/shared/<token>`
   **without a database lookup**. Valid, revoked and unknown tokens get the
   identical redirect; the SPA shows "Link unavailable" as it does today.
3. Every other request (a known crawler, or a UA that does not start with
   `Mozilla/`, such as WhatsApp, Mastodon, Bluesky or curl) gets a `200`
   HTML page. `ShareLinkService.findByToken` decides which card it is:
   - **Live link**: `og:title` = document title (`Untitled` when blank,
     capped at 200 characters); `og:description` = "<Type> shared on
     Wafflebase. Open it in your browser, no account needed."; `og:image` =
     `<API>/s/<token>/image?v=<thumbnailAt ms>` when the document has an
     `lg` thumbnail, else the fallback.
   - **`404` / `410`** from `findByToken` (never existed, revoked, expired,
     document trashed): `og:title` = "Wafflebase", the site description,
     the fallback image.
   - Any other error propagates as a `5xx`. A transient outage should not
     be cached by a crawler as "this is the generic card".

Both cards emit the same tags in the same order: `og:type`,
`og:site_name`, `og:title`, `og:description`, `og:url`, `og:image`,
`twitter:card` (`summary_large_image`), `twitter:title`,
`twitter:description`, `twitter:image`, plus `<title>`,
`<meta name="description">` and `<meta name="robots" content="noindex">`.
Every interpolated value is HTML-escaped (`& < > " '`) and every URL is
absolute.

`og:url` is the `/s/<token>` URL itself, not the `/shared/` one.
Facebook re-scrapes `og:url` as the canonical page; pointing it at the
SPA would send the scraper back to the static host's 404.

The body is a link to `/shared/<token>` and one constant inline script,
`location.replace(document.getElementById('open').href)`, so a person
whose browser was misclassified as a crawler still lands on the document
without a history entry. The page deliberately has **no**
`<meta http-equiv="refresh">`: some scrapers follow it, which would land
them on the SPA's 404 and lose the card. Because the script is constant,
the response's CSP allows exactly its hash:
`default-src 'none'; script-src 'sha256-…'; base-uri 'none';
frame-ancestors 'none'`.

#### `GET /s/:token/image`

Streams the document's `lg` thumbnail when the token is live and the
document has one, with the stored type (`webp`, `png` or `jpeg`),
`X-Content-Type-Options: nosniff` and `Cache-Control: private,
max-age=300`. In every other case (a dead token, no thumbnail, a blob
replaced by a concurrent upload) it answers `302` to the fallback image
with `no-store`, so a crawler that cached the page before a revocation
gets the generic image afterwards. `v` is a cache key only, as on
`GET /documents/:id/thumbnail`.

A dedicated route rather than `GET /documents/:id/thumbnail?token=`:
the card would otherwise publish the document id beside the token, and
that route's `404`/`403`/`410` would turn a stale card into a broken
image instead of the fallback.

### Origins

- **Frontend** (`/shared/` target, fallback image): `frontendUrl()` from
  `oauth/oauth-config.ts`, i.e. `FRONTEND_URL`. It is documented as the
  frontend's public origin, so it carries no router basename; a sub-path
  deployment keeps handing out `/shared/` links (see Frontend below).
  `FRONTEND_URL` is already required (CORS, login redirects).
- **API** (`og:url`, `og:image`): `publicApiUrl()` when the operator set
  any of its sources (`PUBLIC_API_URL`, `WAFFLEBASE_API_ORIGIN`,
  `GITHUB_CALLBACK_URL`). With none set (an install that signs in with
  Google or Apple only), `og:url` is the SPA's `/shared/:token` and the image
  is the fallback picture, since the thumbnail route needs an absolute API
  URL. The request's `Host` and `X-Forwarded-Proto` are never used: they are
  unvalidated, and a crawler caches the card.

### Share host

`PUBLIC_SHARE_URL` (backend) and `VITE_SHARE_LINK_URL` (frontend), set to
the same origin such as `https://share.wafflebase.io`, give share links a
host of their own: the Share dialog copies `<share host>/<token>` instead
of `<api>/s/<token>`. The host is a DNS name and a certificate pointed at
the same backend, nothing else.

`shareHostMiddleware` (`share-link/share-host.ts`), mounted with
`app.use` before the router in `main.ts`, compares the raw `Host` header
with the share host (case, a trailing dot and a default port ignored) and, on a match,
rewrites `/<token>` and `/<token>/image` (a UUID token,
case-insensitive) to the `/s/` routes, query kept. Not `req.hostname`:
under `BACKEND_TRUST_PROXY` it also reads `X-Forwarded-Host`.

The share host is an alias of the API, not a boundary. Every other path
goes on to the router exactly as on the API host: `Host` is the client's
to choose, so no gate keyed on it could keep the API off this host, and
passing through means a `PUBLIC_SHARE_URL` that names the API's own host
breaks nothing. `/s/<token>` keeps working on the API host for every link
already handed out. The `Host` header only picks the rewrite; the card's
`og:url` and `og:image` come from `PUBLIC_SHARE_URL`, never from the
request.

The path is mapped in the backend rather than at the load balancer:
wafflebase.io's ALB is run by AWS Load Balancer Controller v2.5.2, which
has no URL rewrite.

### Crawler detection

`isPreviewCrawler(ua)` is a case-insensitive list of preview-fetcher tokens:
`facebookexternalhit`, `Facebot`, `Twitterbot`, `Slackbot`,
`kakaotalk-scrap`, `Discordbot`, `LinkedInBot`, `TelegramBot`, `WhatsApp`,
`Pinterest`, `redditbot`, `Embedly`, `Iframely`, `SkypeUriPreview`,
`Google-PageRenderer`, `Yeti` (Naver), `Daumoa`, `line-poker`, `Applebot`,
`Mastodon`, `Bluesky`, plus the generic `bot/`, `crawler`, `spider` and
`preview`. The page is served when that matches **or** the UA does not start
with `Mozilla/`, so a new crawler that does not pretend to be a browser
gets a card without a code change. Tokens were picked so in-app browsers
(`KAKAOTALK`, `FBAN`, `Line/`, `Twitter for iPhone`) stay browsers.

Both misclassifications degrade safely: a browser treated as a crawler
gets the page and is sent on by the script; a crawler treated as a
browser follows the 302 to the SPA and shows no card, which is today's
behaviour.

### Frontend

`shareLinkUrl(token)` in `api/share-links.ts`, the one URL builder behind
Copy, the QR code and the native share sheet, returns
`<VITE_SHARE_LINK_URL>/<token>` when that is an absolute http(s) URL (see
Share host), else `<VITE_BACKEND_API_URL>/s/<token>`, resolved against the page origin so a
relative base such as `/api` works. When `VITE_BACKEND_API_URL` is empty
(backend served at the root of the frontend's own origin, behind a proxy
that only forwards the API's prefixes) it keeps returning
`<origin><basename>/shared/<token>`: there is no way to know from the
browser whether that proxy forwards `/s/`. It also keeps the `/shared/`
link when the backend URL is the root of the frontend's own origin, where
`/s/:id` is the SPA's sheet editor route, and whenever
`VITE_FRONTEND_BASENAME` is set: the backend redirects to
`FRONTEND_URL/shared/:token`, which on a sub-path deployment is a 404.

The SPA never loads these links (a browser is redirected to
`/shared/:token`), but it does show them: a link in a chat message has its URL
as `title`, which Sentry copies into a click breadcrumb. So the frontend's
scrubber (`lib/redact-url.ts`) redacts both forms. A token at the root of a host
is matched by its UUID shape. `/s/<token>` is told apart from the SPA's own
`/s/:id`, the sheet editor route (`App.tsx`) whose ids are not capabilities:
`/s/` right after the router's basename (or first, in a path without one), in a
URL with no host or the page's own, is the sheet editor and is kept, and any
other followed by a UUID is a share link. The backend redacts
`/s/` in its access logs and Sentry events as well.

The SPA route `/shared/:token` is unchanged, so every link already handed
out keeps opening the document. No SPA route for `/s/` is added; the
backend never sends a browser there.

### Logging

`/s/<token>` and `/s/<token>/image` join `SECRET_PATH_SEGMENTS` in
`logging/log-safe-url.ts`, so the access log records `/s/<redacted>`.
The share host's `/<uuid>` and `/<uuid>/image` are there too: both the
access log (pino reads `req.originalUrl`) and Sentry's HTTP
instrumentation record the path as it arrived, not the rewritten `/s/`
one. Only a token-shaped root segment is blanked, so `/health` stays
readable; the shape lives in `share-link/share-token.ts`, shared with the
rewrite, so a token the share host serves is always one the logs blank.
Sentry gets the same redaction: `sendDefaultPii: false` does not touch
URLs, so `scrubEvent` in `instrument.ts` (both `beforeSend` and
`beforeSendTransaction`) runs `logSafeUrl` over the request URL and query
string, unparameterized transaction names, span URL attributes and
breadcrumb URLs.

### Share cards

The first version used the document's `lg` thumbnail as `og:image`. Two
problems: most `lg` renditions are WebP, which some unfurlers do not render,
and a bare screenshot does not say it is a Wafflebase link. A document with
no thumbnail got the site's generic picture, which names no document.

A **share card** is a third stored picture per document: a 1200×630
branded image with the logo, the document type and its title, and the `lg`
thumbnail framed on the right ("layout A"). Without a thumbnail the right
side shows the type's icon instead ("layout D"). Fixed text on the card is
English; the title is drawn as the user wrote it.

It follows [document-thumbnails.md](document-thumbnails.md): the browser
draws it and the backend only validates and stores bytes.

- **Drawing** (`frontend/src/lib/share-card.ts`):
  `renderShareCard({ title, type, thumbnail? })` draws onto a canvas and
  returns a JPEG `Blob` under `SHARE_CARD_MAX_BYTES`. Latin text uses the
  brand faces (Fraunces for the wordmark, Inter for the title, JetBrains
  Mono for the type chip), loaded with `document.fonts.load` first. Hangul
  and other scripts fall back to the system UI font. The title wraps to at
  most three lines, stepping the size down before it ellipsizes.
- **Key**: `shareCardKey(title, type, thumbnailVersion)` hashes what the
  card shows. The client sends it with the upload and the document payload
  returns it, so the client redraws only when the key differs.
- **When**: the Share dialog, once the document has a live share link
  (on open, and right after a link is created). A share card matters only
  for a shared document, and the dialog is where the title and thumbnail
  are already at hand. Failures are silent: the card is an enhancement, and
  the preview falls back to the generic image.
- **Storing** (`PUT /documents/:id/share-card`): multipart `card` (PNG or
  JPEG, magic bytes checked like thumbnails, at most 400 KB) plus a `key`
  text field (1–64 chars of `A-Za-z0-9_-`). Gated and throttled like `PUT
  .../thumbnail`: any workspace member. Stores the blob, points
  `Document.shareCardId` / `shareCardKey` / `shareCardAt` at it under a
  row lock, deletes the blob it replaced, and does not advance
  `updatedAt`. Returns `{ shareCardKey }`; the document payload carries
  `shareCardKey` (null = no card), never the blob id. Permanent delete,
  workspace deletion and account deletion remove it with the thumbnails.
  A copy does not get it (the copy's title differs), though it does get
  the thumbnails.
- **Serving**: `/s/:token/image` streams the share card while the link is
  live, else the `lg` thumbnail (so a document shared before cards existed
  keeps its picture until a member opens the Share dialog), and redirects
  to `<FRONTEND_URL>/og-image.png` when there is neither or the link is
  dead. The page's
  `og:image` carries `?v=<shareCardAt>`, so an unfurler that cached an
  older card fetches the new one (`c<shareCardAt>` or `t<thumbnailAt>`).
- **Fonts**: drawing loads the brand faces from Google Fonts, the one
  in-app exception besides the template gallery (`brand-fonts.ts`). It
  happens only when a Share dialog redraws a stale card.

The generic `og-image.png` (homepage, docs site, dead links and documents
with no card) is redrawn in the same layout so every card looks like one
family.

### Alternatives considered

- **Always serve HTML, no UA sniffing.** Simplest and immune to a missing
  crawler token, but every human click pays a blank page and a script
  hop, and every click costs a database lookup. The hybrid only reads the
  database for crawlers and non-browser clients.
- **Always 302, put tags on the SPA's `404.html`.** Static, so the tags
  could not carry the title. Generic cards only.
- **Edge function / CDN worker in front of the static host.** Ties the
  feature to one product and does nothing for self-hosters.
- **Make the backend serve `/shared/:token` for crawlers.** Requires the
  frontend and backend to share a host and a proxy rule; not the default
  topology (wafflebase.io and the API are separate origins).
- **ALB URL rewrite** for the share host (`/<token>` → `/s/<token>` at
  the load balancer). Needs AWS Load Balancer Controller v2.14+; the
  cluster runs v2.5.2. The backend middleware works on any host or
  proxy.

### Rate limiting

Both routes use the global `default` bucket (120/min per IP), the same as
`GET /share-links/:token/resolve`. A higher per-route limit would make the
card a cheaper token-validity oracle than the resolve route. Browser
redirects never touch the database. The image route does not need the
thumbnail route's 600/min: a card has one image.

### Risks and Mitigation

- **The copied link shows a backend host** rather than
  `wafflebase.io/shared/…`: GitHub Pages cannot vary HTML per token. It
  was `api.wafflebase.io/s/…` until the share host
  (`share.wafflebase.io/<token>`) was added; an install without
  `PUBLIC_SHARE_URL` still hands out the API URL. The click lands on the
  familiar URL.
- **WebP thumbnails.** Most `lg` renditions are WebP (PNG/JPEG only when
  the browser cannot encode WebP). Support for WebP `og:image` varies by
  platform and client version and is not documented everywhere; a client
  that rejects it shows a text-only card, not a broken one. Mitigation if it matters: have
  the client also upload a JPEG rendition sized for cards (1200×630) and
  serve that from `/s/:token/image`.
- **Crawlers cache cards.** A link revoked after it was unfurled keeps its
  old card in Slack or Facebook until they re-scrape. The image URL stops
  serving the thumbnail at once (it redirects to the fallback), so only
  the cached copy survives. This is the same exposure as the original
  message, which already carried the link.
- **A crawler not on the list that sends a browser UA** shows no card.
  The list is one constant with tests; adding a token is a one-line change.
- **Backend outage takes clicks down with it.** A click now needs the
  backend to answer the redirect. Opening the shared document already
  needs the backend (resolve, Yorkie auth), so this adds no new
  dependency, only a hop.
- **`FRONTEND_URL` mis-set.** The redirect goes wherever it points. It is
  already the login redirect target, so a wrong value breaks sign-in first.
