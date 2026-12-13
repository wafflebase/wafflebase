# Remote MCP connector with OAuth 2.1 and granular edit routes

Design doc: [remote-mcp.md](../../design/remote-mcp.md)

Goal: Muse (Meta), Claude and ChatGPT connect to Wafflebase with one consent
click and can make small, safe edits to every document type. Research
(2026-12-13): Muse's directory accepts OAuth or API keys and classifies tools
as Read / Write / Sensitive write; MyRealTrip's "one click" is a public,
unauthenticated search MCP, so ours needs real OAuth.

Built as parallel workstreams in separate worktrees, merged into one branch
(`feat/remote-mcp-connector`). Shared contracts were committed first:
`oauth/oauth-token.types.ts`, a stub `OAuthTokenService`, stub
`OAuthModule` / `McpModule` wired into `app.module.ts`, and the route tables
in the design doc.

## W1 — OAuth 2.1 authorization server (backend)
- [ ] Prisma models + migration: OAuthClient, OAuthAuthorizationRequest,
      OAuthAuthorizationCode, OAuthGrant, OAuthToken
- [ ] Metadata endpoints (RFC 9728 / RFC 8414)
- [ ] /oauth/authorize, requests/:id, decision, token, register, revoke
- [ ] CIMD fetch with SSRF guards; DCR rate limit; pre-registered clients
- [ ] Refresh rotation with family revocation
- [ ] `wfo_` branch in CombinedAuthGuard; grants list/revoke API
- [ ] Unit tests

## W2 — Consent page + Connected apps (frontend)
- [ ] `/oauth/consent` page (workspace picker, read-only default, warnings)
- [ ] Connected apps section in user settings with revoke
- [ ] Tests

## W3 — MCP server (backend)
- [ ] SDK v2 stateless Streamable HTTP at POST /mcp (both protocol revisions)
- [ ] 401 + WWW-Authenticate resource_metadata; accepts wfo_ and wfb_
- [ ] Tools per design table with annotations, loopback v1 client
- [ ] Tests

## W4 — Docs and notes granular edits (engine + backend)
- [ ] Markdown → blocks importer in packages/docs
- [ ] Block list / insert / delete routes; replace-text (docs, notes);
      notes append
- [ ] Tests

## W5 — Slides element text, search, chat, revisions (backend)
- [ ] `GET documents?q=` for API keys
- [ ] Slide element list + text patch
- [ ] API-key chat channels list + post message
- [ ] Revisions list / snapshot / restore
- [ ] Tests

## W6 — Integration
- [ ] Merge workstreams, resolve module registration conflicts
- [ ] Documentation site: MCP connector page; rest-api pages for new routes
- [ ] pnpm verify:self green
- [ ] /self-review, PR

## Review
