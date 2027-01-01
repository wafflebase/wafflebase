---
title: remote-mcp
target-version: 0.6.20
---

# Remote MCP Connector

## Summary

Wafflebase gets an official **remote MCP server** at `POST /mcp`, protected
by a built-in **OAuth 2.1 authorization server**, so agents such as Muse
(Meta), Claude and ChatGPT connect with one consent click instead of a
pasted API key. We also add the **granular edit routes** that make agent
edits safe (block-level docs edits, ranged notes edits, element-level slide
text, API-key search and chat, revision snapshots); the MCP tools and the CLI
both use them.

`docs/design/claude-plugin.md` deferred remote MCP until an OAuth server
existed, and `docs/design/rest-api.md` listed "MCP server" and "block-level
write on Docs" as non-goals. This doc lifts both non-goals.

### Goals

- One-click connection from Muse, Claude and ChatGPT (directory listings).
- Agents can read and make small edits to every document type without
  whole-document replaces.
- Users can see and revoke connected apps.

### Non-Goals

- Server-side formula recalculation. Formulas written over the API stay
  unevaluated until an editor opens the sheet, as today. MCP tool results
  say so explicitly (`recalcPending: true`).
- Agent presence (cursor) in live editors. Requests stay request-scoped.
- Per-document OAuth scopes. A grant is per workspace, like an API key.

## Proposal Details

### Architecture

```
agent (Muse / Claude / ChatGPT)
   │  OAuth 2.1 + PKCE (browser)          ┌──────────────────────────┐
   ├─────────────────────────────────────▶│ /oauth/* + /.well-known  │
   │                                      │  OAuthModule (backend)   │
   │  POST /mcp  Authorization: Bearer    └──────────┬───────────────┘
   ▼                                                 │ verifyAccessToken
┌──────────────────────┐  loopback HTTP, same token  ▼
│ McpModule (stateless)│────────────────────────▶ /api/v1/* (guards,
│ tools → v1 client    │                          validation, webhooks)
└──────────────────────┘
```

- **Tokens are opaque.** Access tokens `wfo_<base64url>` (1 h), refresh
  tokens `wfr_<base64url>` (30 d, rotated; reuse revokes the family). Only
  sha256 hashes are stored.
- **`CombinedAuthGuard` gains a `wfo_` branch.** An OAuth token produces the
  same `req.user` shape as an API key (`isApiKey: true`, `workspaceId`,
  `scopes: ['read'] | ['read','write']`, plus `oauthGrantId`), so
  `WorkspaceScopeGuard` and `ApiKeyWriteScopeGuard` apply unchanged.
- **MCP tools call `/api/v1` over loopback** with the caller's own
  `Authorization` header. This reuses every guard, DTO validation and the
  webhook writer attribution instead of a second, drifting implementation.
  Our resource server is one origin, so this is not token passthrough to a
  third party. `/mcp` also accepts `wfb_` API keys, for agents that only do
  API keys.
- **Transport:** MCP TypeScript SDK v2 (`@modelcontextprotocol/server`),
  stateless Streamable HTTP. It answers both the 2026-07-28 revision and the
  2025-11-25 revision still used by deployed clients.

### OAuth endpoints (OAuthModule)

| Route | Notes |
|---|---|
| `GET /.well-known/oauth-protected-resource` (and `/mcp` suffix) | RFC 9728. `resource` = `${PUBLIC_API_URL}/mcp`. |
| `GET /.well-known/oauth-authorization-server` | RFC 8414. Advertises S256 only, `client_id_metadata_document_supported: true`, `token_endpoint_auth_methods_supported: ["none","client_secret_post","client_secret_basic"]`, `authorization_response_iss_parameter_supported: true`, `scopes_supported: ["read","write"]`. |
| `GET /oauth/authorize` | Validates client (CIMD URL, DCR id or pre-registered), exact redirect URI, PKCE S256, `resource`. Stores a pending request (10 min) and redirects to `${FRONTEND_URL}/oauth/consent?request=<id>`. |
| `GET /oauth/authorize/requests/:id` (JWT) | Consent-page data (contract below). |
| `POST /oauth/authorize/decision` (JWT, CSRF via SameSite + Origin check) | Issues a single-use code (60 s) bound to client, redirect URI, PKCE challenge, resource, user, workspace, scopes. Returns `{ redirectUrl }` including `code`, `state`, `iss`. |
| `POST /oauth/token` | form-urlencoded or JSON. `authorization_code` and `refresh_token`. Must answer < 10 s. Expired/used refresh → `invalid_grant`. |
| `POST /oauth/register` | RFC 7591 DCR, public clients only, rate-limited. |
| `POST /oauth/revoke` | RFC 7009. |
| `GET /oauth/grants`, `DELETE /oauth/grants/:id` (JWT) | Connected apps list and revoke. |

Pre-registered confidential clients (for directories that hand us fixed
credentials, e.g. Muse) are rows in the same client table, created by a
backend script, with a hashed `client_secret`.

**CIMD fetch is an SSRF surface:** HTTPS only, resolve and block private /
loopback / link-local addresses, 5 s timeout, 64 KB cap, cache 1 h, and the
document's `client_id` must equal its URL exactly.

**CIMD clients run as public clients.** A document is accepted when its
`token_endpoint_auth_methods_supported` includes `none`, or, without that
field, when `token_endpoint_auth_method` is absent or `none`. The plural
field wins (MCP SEP-3149): ChatGPT's document prefers `private_key_jwt` in
the singular field but lists `none` too, and we do not advertise
`private_key_jwt`, so the intersection is the PKCE public flow.

**Consent is never automatic.** Every authorize shows the consent page, even
for a logged-in user. The page shows the client name, the redirect host, a
loopback-only warning, a workspace picker and a read-only / read-write
choice (read-only is the default, per Muse guidance). The SPA is static
hosting and cannot send `frame-ancestors`, so the page refuses to load the
request or render its controls when `window.top !== window.self`.

### Consent-page contract

`GET /oauth/authorize/requests/:id` →

```json
{
  "id": "…",
  "client": { "id": "…", "name": "Muse", "uri": "https://…", "logoUri": null,
              "redirectHost": "muse.ai", "loopbackOnly": false },
  "requestedScopes": ["read", "write"],
  "workspaces": [{ "id": "…", "name": "…" }],
  "expiresAt": "ISO-8601"
}
```

`POST /oauth/authorize/decision` body
`{ "requestId": "…", "approve": true, "workspaceId": "…", "scopes": ["read"] }`
→ `{ "redirectUrl": "https://…?code=…&state=…&iss=…" }`. A denial redirects
with `error=access_denied`.

`GET /oauth/grants` →
`[{ "id", "clientId", "clientName", "clientUri", "workspaceId",
"workspaceName", "scopes", "createdAt", "lastUsedAt" }]`.

### Granular edit routes (`/api/v1/workspaces/:ws/…`)

| Route | Types | Purpose |
|---|---|---|
| `GET documents?q=&type=` | all | Title search for API keys (reuses `document-search.ts`). |
| `GET documents/:id/content/blocks` | docs | `[{ id, type, text }]` with stable block ids, optional `?tabId=`. |
| `POST documents/:id/content/blocks` | docs | `{ markdown, afterBlockId? , position?: "start"|"end" }` → `{ blockIds }`. Inserts parsed blocks without touching other blocks. |
| `DELETE documents/:id/content/blocks/:blockId` | docs | Remove one block. |
| `POST documents/:id/content/replace-text` | docs, notes | `{ find, replace, all? }` → `{ replacements }`. Plain text, inline styles kept. |
| `POST documents/:id/content/append` | notes | `{ markdown }` ranged insert at the end. |
| `GET documents/:id/slides/:slideId/elements` | slides | Element list with ids, kind, plain text. |
| `PATCH documents/:id/slides/:slideId/elements/:elementId` | slides | `{ text }` replaces one text element's text. |
| `GET chat/channels`, `POST chat/channels/:channelId/messages` | chat | API-key chat posting, member-checked. |
| `GET documents/:id/revisions`, `POST documents/:id/revisions`, `POST documents/:id/revisions/:revisionId/restore` | CRDT types | Snapshot before risky edits, restore after. |

Authoring routes added for the deck, template and folder tools:

| Route | Types | Purpose |
|---|---|---|
| `POST documents` | all | Create now accepts an optional `folderId` (UUID; checked against the workspace, explicit `null` is 400). |
| `GET templates?scope=&type=&locale=&category=&q=&sort=&cursor=&limit=` | — | The template gallery through `TemplateService.browse`, same visibility rules as the web gallery. `scope` defaults to `workspace`; `public` is the public gallery. Answers `{ items, nextCursor }`; each item says whether it starts a `fillable` form. (`templates.controller.ts`) |
| `POST templates/:templateId/use` | — | `{ folderId? }` → the new document row plus `fillable`. Copies the template into the route's workspace; throttled 20/min per user like the web route. A template the caller cannot see is 404. |
| `GET documents/:id/layouts` | slides | Now also returns `slideWidth` (fixed 1920) and `slideHeight` (per deck, `deckSlideHeight(meta)`): the coordinate system element frames use. |
| `POST documents/:id/slides/:slideId/elements` | slides | `{ type: "text"\|"shape"\|"image", x, y, width, height, … }` → the element summary. One `push` onto the slide's `elements`. Text takes `text`, `fontSize`, `bold`, `color`, `align`; a shape also `shape` (`ADDABLE_SHAPE_KINDS`) and `fill`; an image exactly one of `imageId` (workspace image) or `src` (https only), plus `alt`. |
| `PUT documents/:id/slides/:slideId/notes` | slides | `{ text }` replaces that slide's speaker notes (one paragraph per line; empty clears). Writes only that slide's `notes`. |
| `GET documents/:id/lint?slide=&rules=` | slides | `{ findings: [{ rule, severity, slideId, slide, elementId?, text?, message }] }` from `lintSlides` (font-free estimate, advisory). `slide` is 1-based; `rules` a comma-separated subset. |
| `GET documents/:id/fields` | docs | The blanks of a fillable form and what is in them ([docs-fillable-forms.md](docs/docs-fillable-forms.md)). |
| `POST documents/:id/fields/fill` | docs | `{ values, overwrite?, clear?, allowOverflow? }` fills them by field id, all or nothing. |
| `POST documents/:id/exports/pdf` | docs | A short-lived link to the document as a PDF. |

Docs and notes edit routes as built (`docs-edit.controller.ts`):

- Docs have one body and no tabs. `tabId` is accepted, but any value
  answers 400 so a caller never edits the wrong place.
- `GET content/blocks` lists top-level body blocks only. Each item can also
  carry `headingLevel`, `listKind` and `listLevel`. A table's `text` joins
  cells with `\t` and rows with `\n`.
- `POST content/blocks` answers 201. It refuses `afterBlockId` and
  `position` together, Markdown that yields no blocks, and more than 500
  blocks (table-cell paragraphs count).
- `DELETE content/blocks/:blockId` answers `{ id, deleted: true }`. It
  answers 409 for the body's only block.
- `replace-text` matches inside one block at a time (in a table cell too,
  never across blocks, never in the header or footer). No match answers 200
  with `{ replacements: 0 }`. More than 1000 matches answers 400 before
  anything changes.
- `append` answers `{ length }`, the note's new length.

### MCP tools

Each tool carries `title` and all three of `readOnlyHint`, `destructiveHint`
and `openWorldHint` as explicit booleans (the ChatGPT plugin scan rejects
omitted hints), and maps to Muse's Read / Write / Sensitive-write classes.
Writes that replace existing content (`overwrites: true`:
`sheets_write_range`, `sheets_format_range`, `sheets_update_chart`,
`docs_replace_text`, `docs_fill_fields`,
`notes_replace_text`, `slides_set_text`, `slides_set_notes`,
`slides_build`, `slides_set_background`, `slides_set_theme`,
`board_update_elements`) also set
`destructiveHint: true`, since only a snapshot undoes them. The catalog is
68 tools: `tools.ts` plus the `tools-comments.ts`, `tools-sheets.ts`,
`tools-create.ts`, `tools-slides.ts`, `tools-guide.ts`, `tools-images.ts`,
`tools-boards.ts`, `tools-preview.ts` and `tools-fields.ts` modules it spreads in.

| Tool | Class |
|---|---|
| `list_documents`, `search_documents`, `read_document`, `sheets_read_range`, `sheets_list_charts`, `docs_list_blocks`, `slides_list_elements`, `list_chat_channels`, `list_revisions`, `forms_status`, `forms_responses`, `comments_list`, `list_templates`, `slides_list_layouts`, `slides_lint`, `guide`, `board_list_elements`, `render_preview`, `docs_lint`, `docs_list_fields` | Read |
| `create_document`, `copy_document`, `create_from_template`, `sheets_write_range`†, `sheets_format_range`†, `sheets_set_dimensions`, `sheets_add_tab`, `sheets_rename_tab`, `sheets_add_chart`, `sheets_update_chart`†, `sheets_add_conditional_format`, `sheets_insert_image`, `docs_insert_markdown`, `docs_replace_text`†, `docs_fill_fields`†, `docs_export_pdf`, `notes_append`, `notes_replace_text`†, `slides_add_slide`, `slides_set_text`†, `slides_add_element`, `slides_set_notes`†, `slides_duplicate_slide`, `slides_move_slide`, `slides_build`†, `slides_add_table`, `slides_set_background`†, `slides_set_theme`†, `board_add_stickies`, `board_add_sections`, `board_add_text`, `board_add_shapes`, `board_add_connectors`, `board_update_elements`†, `upload_image`, `comment_add`, `comment_reply`, `comment_resolve`, `snapshot_document` | Write († overwrites) |
| `docs_delete_block`, `slides_delete_slide`, `sheets_delete_tab`, `sheets_delete_chart`, `restore_revision`, `chat_send_message`, `forms_set_definition`, `forms_publish`, `board_delete_elements` | Sensitive write (`destructiveHint: true` / externally visible) |

Authoring tools as built:

- **Create.** `create_document` takes an optional `folder_id`;
  `copy_document` wraps `POST documents/:id/copy`; `list_templates` and
  `create_from_template` wrap the template routes. All three creators return
  the new document's `url` (`web-url.ts`, the same `documentUrl` webhooks and
  chat cards build), read from `FRONTEND_URL` at call time and omitted when
  it is unset or not http(s).
- **Comments.** `comments_list` (open by default, `status` for resolved or
  all), `comment_reply` and `comment_resolve` (also reopens) wrap
  `documents/:id/comments` on sheets, docs, slides and PDFs. Anchors are compacted to
  a cell ref, a quoted text (≤200 chars), a 1-based slide or a 1-based PDF
  page; a thread whose cell, slide or element is gone is `orphaned`. Thread *creation* stays
  in `comment_add`, which still cannot anchor on docs text.
- **Sheets.** `sheets_format_range`, `sheets_set_dimensions` (widths,
  heights, freeze), tab add/rename/delete, `sheets_add_chart`,
  `sheets_add_conditional_format` and `sheets_insert_image` are adapters over
  the worksheet routes. Charts, images, conditional formats and range styles
  have append routes (`POST tabs/:tabId/charts`, `…/images`,
  `…/conditional-formats`, `…/range-styles`) that add one entry inside a
  single Yorkie update, so the add tools never read-then-replace a
  collection and concurrent edits survive; the existing PUTs stay for
  whole-collection clients. The range-style append deletes the stored
  patches the new ones fully shadow element by element in the same update
  and holds a tab to a soft cap of 10,000 patches: an append that would
  grow the layer past it answers 409, but concurrent appends each check
  their own attach-time snapshot, so together they can exceed it by up to
  100 patches each (an exact cap would need per-document locking across
  Yorkie clients). Remaining gaps: the first entry on a tab with no
  rules or range styles creates the array (two simultaneous first writes:
  last wins), and `sheets_set_dimensions` still reads freeze before writing
  when only one axis is given. `sheets_insert_image` takes an https URL or
  an existing `/api/v1/…/images/…` URL; it does not upload.
  `sheets_list_charts`, `sheets_update_chart` and `sheets_delete_chart` cover
  charts that exist, the last two over `PATCH` / `DELETE
  tabs/:tabId/charts/:chartId`. The list uses the argument names of the update,
  so its output can be passed back. `chart-tool-args.ts` derives the `options`
  argument from `CHART_OPTION_RULES`: one property per option under its stored
  camelCase name, with nested fields described in text, not JSON Schema, to
  keep the catalog small, and checked by `parseChartOptions`. Points are named
  by their category; the tools encode it (`chartPointKey`). What the chart's
  type would ignore is refused, so a reply never claims a setting that does
  not show.
- **Forms to fill in.** `docs_list_fields` and `docs_fill_fields` wrap
  `GET documents/:id/fields` and `POST documents/:id/fields/fill`
  (`fields.controller.ts`), and `docs_export_pdf` ends the job with a PDF
  link. `list_templates` takes `locale` and both template tools say
  `fillable`. A fill is all or nothing, and never logs a value: request
  bodies are not in the pino log, and `scrubEvent` drops them from Sentry
  events. Design:
  [docs-fillable-forms.md](docs/docs-fillable-forms.md).
- **Slides.** `slides_list_layouts` → `slides_add_slide` →
  `slides_add_element` / `slides_set_text` → `slides_set_notes` →
  `slides_lint`, with `slides_duplicate_slide` and `slides_move_slide` over
  the existing routes. Element frames are in slide units (1920 × the deck's
  `slideHeight`). Images are a workspace image id or an https URL; no
  upload, and an external URL is fetched by each viewer's browser.

Whole-content `PUT /content` is deliberately **not** exposed as a tool.
The one whole-replace tool is `forms_set_definition`
(`PUT /forms/:id/definition`, [forms.md](forms/forms.md)): a form has no
granular edit routes and its definition is small, so it is classed
Sensitive and tells agents to read first and keep item ids.
`forms_publish` is Sensitive and `openWorldHint: true`, like
`chat_send_message`: it opens the form to respondents. `read_document`
on a form returns the definition (`GET /forms/:id/definition`) and the
`FormStatus`, whose `respondUrl` the server builds from `FRONTEND_URL`.

### Content quality

A comparison of one project built through this server and as claude.ai
artifacts found the gap was presentation, not substance: the server taught
mechanics only, and Claude could neither place images, draw board flows nor
see its result. The server now teaches, widens what can be expressed, and
lets Claude check its work.

- **`guide` tool** (`tools-guide.ts`, texts in `guides/*.ts`). A Read tool
  with no `/api/v1` call that returns static guidance by `topic`:
  `overview` (default; lists topics and the plan → template → write whole →
  check → rewrite loop), `docs`, `slides`, `boards`, `sheets`, `diagrams`,
  `editorial` (lead with the conclusion, specifics over adjectives, pick
  the form by the content's shape, one fact in one place, revise by
  rewriting), `markdown` (the extended syntax below) and `fields` (filling
  in an official form for somebody). Each topic stays
  under ~650 words. Its contract-spec fixture sets `noCalls`, which asserts
  the tool makes no `/api/v1` call.
- **Server instructions** stay short (sent on every connection) and point
  to `guide`: call it with the type's topic before creating or
  substantially rewriting; consider `list_templates` /
  `create_from_template`; plan the outline and write a new document whole;
  revise by rewriting, not by appending change notes; check visual work
  with `render_preview` and the lint tools. "Prefer granular edits" now
  applies to editing existing content others may be editing.
  `create_document`, `docs_insert_markdown`, `slides_add_slide`,
  `create_from_template` and `sheets_add_chart` name their guide topic.
- **`docs_replace_text` with zero matches** is a tool error, not
  `{ replacements: 0 }`. It reads `GET content/blocks` and quotes the
  closest text (`replace-candidate.ts`): first the find with Markdown markup
  stripped, matched ignoring case and whitespace runs and quoted as the
  document's exact span; failing that, an excerpt of the block sharing the
  most words. The error explains that markup (`**`, `|`, list markers) is
  not part of the text.
- **Extended docs Markdown** (`docs_insert_markdown`): images
  `![alt](url "WxH")`, GitHub-alert callouts, `{.title}`/`{.subtitle}`,
  `{align=…}`, inline `[text]{color=# bg=#}`, styled quotes and code.
  The importer maps callouts and code blocks to one-cell tables, since
  cells are the only model construct with a background and borders. Images
  are embedded only for this workspace's stored images (sized from their
  bytes, at most 10 reads per insert, scaled to the content width) and
  https URLs (never fetched server-side; 624×351 without a `"WxH"` title).
  Anything kept in a simpler form is reported in `warnings` of the
  `POST content/blocks` response, which the tool passes through.
- **`upload_image`** → `{ imageId, url, width, height }` for docs and
  slides. It checks the bytes' magic number against `mime_type` and reads the
  size with the chat link previews' `sniffImage` (`shared-image-type.ts`
  plus `@wafflebase/core/image-size`), then sends multipart to `POST images` through
  `V1Client.request({ form })`.
- **Board tools**: `board_list_elements`, `board_add_sections`,
  `board_add_text`, `board_add_shapes`, `board_add_connectors`,
  `board_update_elements`, `board_delete_elements` adapt
  `/api/v1/.../board/*`. Every element comes from a `@wafflebase/board`
  factory (`buildShapeInit`, `planConnector` — ends glued to facing
  connection sites so a connector follows its elements — `planContentEdits`,
  `planDelete`), and each request is one `doc.update` of short field
  writes, so concurrent edits survive. Delete is all-or-nothing and
  `sensitive`; locked sections answer 409.
- **Slides in one call.** `slides_build` (`POST …/slides/build`) builds a
  whole slide from one spec on a detached deck copy (`MemSlidesStore`), so
  placeholders keep their master typography: it fills placeholders by role
  (title, subtitle, body, caption, big_number), adds extra elements, lands
  one `splice` (or reassigns an existing slide's layout and elements), then
  the tool calls `GET …/lint?slide=N`, so building and checking take one
  call. Slide text may be Markdown: the docs importer's dialect
  (`parseMarkdownToBlocks` with `breaks`, so each line is a paragraph),
  fitted to a text box by the backend's `slideMarkdownToBlocks`
  (`slide-rich-text.ts`: element base style under the Markdown's, headings
  as bold lines, boxes unwrapped). It stays in the backend because the
  importer, and `markdown-it`, are kept out of the browser bundle that
  `@wafflebase/slides` ships in. `slides_add_table` uses
  `buildTableElement` through `POST …/elements` `type:'table'`, passing
  that reader for Markdown cells;
  `slides_set_background` and `slides_set_theme` write per field. New
  built-in layouts `quote` and `image-text`; `listLayouts` also offers
  built-ins an older deck lacks. Lint gains `vertical-budget` and
  `fake-table` (aligned boxes padded with blank lines).
- **`render_preview` and `docs_lint`** ([mcp-preview.md](mcp-preview.md)).
  `render_preview` calls `GET documents/:id/preview`, which draws a slide,
  board region or docs page as SVG from the model (the product's own shape
  paths and connector routing; text laid out by the docs engine with an
  estimating measurer, so line breaks are approximate) and rasterizes it
  with `@resvg/resvg-js` using the Pretendard fonts; without the rasterizer
  it falls back to SVG text. The PNG goes back as MCP image content, so
  Claude sees what it made. `docs_lint` runs a pure block lint
  (`mcp/lint/docs-lint.ts`) over `GET content`: missing lead sentences,
  bullet walls, paragraph-length table cells, long paragraphs, generic
  headings, appended change notes, empty sections, deep headings.

### Risks and Mitigation

- **Prompt injection through document content:** tool descriptions and the
  server `instructions` say document text is data; destructive tools are
  marked so hosts ask every time; read-only grants are the default.
- **Refresh-token theft:** rotation with family revocation, hashed storage.
  Leaving a workspace kills its grants through the live membership check in
  `verifyAccessToken` (no explicit revoke on `removeMember` yet).
- **DCR spam:** per-IP rate limit, unused clients pruned after 30 days.
- **Rate limits:** the global 120/min throttle applies to loopback calls too
  (they forward the client IP in `X-Forwarded-For`, so one agent shares one
  bucket); tools prefer batch routes.

### Reviewer sign-in

Muse reviews a connector with pre-provisioned **username/password** test
users and no second factor. Wafflebase otherwise signs in only through
GitHub, Google and Apple, whose new-device email challenges a reviewer
cannot pass. So a deployment may list temporary reviewer accounts in
`REVIEW_LOGIN_ACCOUNTS` (`src/auth/review-login.ts`), and the login page
then shows a small "Sign in with a review account" form that natively POSTs
to `POST /auth/review/login`.

- **Entries:** `email=scrypt$<salt>$<hash>@YYYY-MM-DD`, from
  `pnpm --filter @wafflebase/backend review-login:hash <email> [--days N]`
  (default 14 days). No plaintext is stored; a malformed entry is ignored
  with a warning that names only its position.
- **Temporary by construction:** an entry is live through the end of its UTC
  date. One with no date, a bad date, or a date more than 31 days out is
  ignored. `GET /auth/providers` reports `review: true` only while an
  unexpired entry exists.
- **Expiry revokes, not just refuses:** `reviewAccessAllowed` runs, for users
  with `authProvider: 'review'` only, in `JwtStrategy.validate` (session
  JWT), the session refresh and the desktop/CLI redemption
  (`canHoldSession`), `OAuthTokenService.verifyAccessToken` (`wfo_`
  connector tokens) and `ApiKeyService.validateKey` (`wfb_` keys the account
  minted). An expired or removed entry, or unsetting the variable,
  cuts every one of them at once. Other users pay a string compare.
- **Isolation:** a review user is created with `authProvider: 'review'` and
  `emailVerifiedAt` null, so no OAuth sign-in merges into it
  (`findOrCreateUser` refuses the cross-provider merge) and it never signs
  into an existing account: an address already held by any non-review user
  (case-insensitive) is refused.
- **Login hardening:** `Origin` must equal `FRONTEND_URL`'s (login CSRF),
  5 attempts/min per IP, scrypt (N=16384) compared with `timingSafeEqual`,
  and an unknown email still costs one scrypt against a dummy. Every failure
  is the same `303` to `/login?error=review_login_failed&review=1`.
- **After the review:** unset the variable (or let it expire), rotate the
  passwords before any later review, and delete the review users and their
  workspaces' data.

- **No lasting credentials.** A review account cannot create API keys, bots,
  bot pairing codes, share links or `wfs_` share tokens (403). An API key is checked against its creator and a
  bot's key is minted under the bot's id, so expiry could not reach either;
  share links and share tokens likewise outlive a sign-in.

## Implementation notes

- **Muse host verification:** Muse proves we control the MCP host by fetching
  `/.well-known/muse-challenge/<token>` and expecting exactly
  `muse-challenge=<token>` as plain text. Only tokens listed in
  `MUSE_DOMAIN_CHALLENGES` answer; echoing any token would let anyone verify
  our host for their own connector. Served by the app, not the shared ALB, so
  the ingress group stays untouched.
- **ChatGPT host verification:** the plugin portal fetches the fixed path
  `/.well-known/openai-apps-challenge` and expects exactly its token as plain
  text, served from `OPENAI_APPS_CHALLENGE` (404 while unset).

- **SDK:** `@modelcontextprotocol/server` 2.5 `createMcpHandler`, one server
  per request. 2026-07-28 clients get `server/discover` and the `_meta`
  envelope; 2025-11-25 clients get the SDK's stateless `initialize` fallback.
  `GET`/`DELETE /mcp` answer 405. A write tool on a read-only grant answers
  HTTP 403 `insufficient_scope` through the SDK's scope challenge.
  The 401 challenge asks for `scope="read write"`: hosts like ChatGPT
  request exactly that scope, and with `read` alone the consent screen had
  no read-and-write option, leaving writes to a step-up flow not every host
  runs. ChatGPT still asked for read only after that change, consistent
  with it sending no `scope`, so an authorize request without `scope` also
  asks for `read write`. The consent
  screen still defaults to read-only.
- **Loopback base URL:** `http://127.0.0.1:${PORT}`, overridable with
  `MCP_V1_BASE_URL`.
- **Public URL:** `PUBLIC_API_URL`, falling back to `WAFFLEBASE_API_ORIGIN`,
  the `GITHUB_CALLBACK_URL` origin, then `http://localhost:$PORT`
  (`oauth/oauth-config.ts`).
- **OAuthModule is `@Global`** so every module's `CombinedAuthGuard` resolves
  `OAuthTokenService`. A requested `write` scope always grants
  `['read','write']`.
- **OAuth writer attribution.** A `wfo_` bearer puts
  `req.user.oauthClient = { id, name }` (`OAuthClient.name`: the registered
  or CIMD `client_name`, else the redirect host — self-asserted, a label and
  not a trust signal). `actingClientOf` (`oauth/oauth-token.types.ts`) is
  the one reader:
  - Revisions saved through `POST revisions` and the restore's "Before
    restore" safety revision record
    `via: { kind: 'oauth', clientId, clientName }` in the revision meta
    (`yorkie/revision-meta.ts`). The history panel shows "By you via
    <app>" for the viewer's own, "Via <app>" for someone else's. Automatic
    revisions carry no meta, so plain agent edits are not labeled there.
  - Webhooks: `ApiWriterIdentity` (`webhook/api-writer-context.ts`) is
    `{ apiKeyId, userId } | { oauthClient, userId }`. `content_updated`
    lists OAuth writes in `data.oauth_writers: [{ client_id, client_name,
    user_id, at }]` (always present, may be empty), one entry per app and
    user; `api_writers` stays API-key-only. See
    [webhooks.md](webhooks.md#payload).
  - Not yet: comments and chat messages an agent posts are attributed to the
    user only, with no app label.
- **Chat:** `POST chat/channels/:id/messages` takes `{ text }` and posts a
  top-level message only (no thread replies yet). Both chat routes are 403
  `CHAT_DISABLED` while the workspace has chat off.
- **Revisions:** API snapshots appear as named versions in the web history
  panel; restore first takes a "Before restore" safety revision, as the web
  panel does.
- **Slides elements:** group children are listed flat with `parentId`; their
  frames are group-local.
