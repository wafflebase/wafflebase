---
title: docs-site
target-version: 0.1.0
---

# VitePress Documentation Site

## Summary

A VitePress-based documentation site at `packages/documentation` provides
user guides for each shipped module (Sheets, Docs, Slides, Notes, Board,
Forms, and PDF/Image files), guides for working through an AI agent, and
developer references (MCP, REST API, CLI, self-hosting). Served at
`wafflebase.io/docs` as a subpath of the existing GitHub Pages deployment.
Pages are grouped by audience in the nav, organized by task and Diátaxis
page type, and `packages/documentation/STYLE.md` holds the writing rules.

## Goals

- Provide markdown-based documentation for end users and developers
- Deploy under `/docs` subpath alongside the existing frontend
- Integrate into the monorepo build pipeline
- Update homepage navigation to link to the docs site
- Offer every page in English and Korean

## Non-Goals

- Replacing internal design docs (`docs/design/`) with VitePress
- Languages beyond English and Korean
- Full-text search (VitePress built-in local search is sufficient for now)

## Proposal Details

### Package Structure

```
packages/documentation/
├── package.json              # @wafflebase/documentation
├── STYLE.md                  # Writing rules: page types, titles, steps, screenshots (not built)
├── .vitepress/
│   ├── ko.mjs                # Korean nav/sidebar labels, theme and search strings
│   ├── config.ts             # base: '/docs/', audience nav, four sidebars
│   ├── llms.mjs              # buildEnd: llms.txt, llms-full.txt, per-page .md
│   └── theme/
│       ├── index.ts          # Extends the default theme; PageActions in `doc-before`
│       ├── audiences.mjs     # AUDIENCE_PATHS: landing cards, shared with llms.mjs
│       ├── components/       # AudienceCards.vue, ClientTabs.vue, PageActions.vue
│       └── style.css         # Brand overrides
├── scripts/gen-mcp-tools.mjs # Generates the MCP tool table in developers/mcp.md
├── scripts/sync-ko.mjs       # Anchors and links of the Korean pages; parity check
├── ko/                       # The Korean edition: every page below, same paths
├── index.md                  # Landing page: <AudienceCards />, per-editor row
├── start/                    # Getting started, concepts, phone, desktop app, troubleshooting
├── collaborate/              # Workspaces, sharing, comments, chat, report/block, history, templates, folders, trash
├── files/                    # Upload, PDFs, images, import and export
├── agents/                   # Overview, connect, recipes, review, security, limits
├── sheets/ docs-editor/ slides/ notes/ board/
│   ├── index.md              # Section overview: quick start + task map
│   ├── <tutorial>.md         # build-a-budget, write-a-proposal, build-a-deck, run-a-retro
│   ├── <task>.md             # One how-to per task family
│   └── keyboard-shortcuts.md # Reference
├── developers/
│   ├── index.md, mcp.md, claude-code-plugin.md, bots.md, webhooks.md
│   ├── cli/                  # Install and sign in + one reference page per area
│   ├── api/                  # Overview, quickstart, one page per resource family
│   └── self-hosting/         # Overview, local dev, configuration, sign-in, deploy, optional features, troubleshooting
├── guide/ pdf/ …             # Moved-page stubs: `search: false` + meta refresh to the new URL
└── public/images/<section>/  # Screenshots (desktop 1440×900, phone 393×659)
```

### VitePress Configuration

- `base: '/docs/'` so all asset/link paths are prefixed correctly
- Top nav grouped by audience, matching the homepage's RoutesSection:
  **Use Wafflebase** (a dropdown: Getting started, Sheets, Docs, Slides,
  Notes, Board, Forms, Files, Collaborate), **Work with AI** (`/agents/`),
  **Build** (`/developers/` except self-hosting) and **Self-host**
  (`/developers/self-hosting/`). Each item's `activeMatch` highlights its
  group. Page URLs did not change; only the grouping did, so no stubs
  were needed
- Four sidebars, one per audience. Every user page shares `/` (Get
  started, Collaborate & organize, the editors, Files; editor sections open
  collapsed); `/agents/`, `/developers/` and `/developers/self-hosting/`
  get their own. VitePress picks the longest matching key, so the
  self-hosting sidebar wins over `/developers/`. A page lives in one
  sidebar; another audience's sidebar may link to it (the Work with AI
  sidebar links the Claude Code plugin, MCP and bot pages) but never
  copies it
- Every page's frontmatter carries `audience: editor | agent | developer |
  operator`, the one reader it is written for (`STYLE.md`, *Audience and
  scope*). It follows the reader, not the folder (the Claude Code plugin
  page is `agent`); moved-page stubs carry their target's audience; only
  `index.md` lists several. It is authoring metadata: no build step reads
  it yet
- Sidebar labels match page H1s (a section's `index.md` is "Overview"); page
  types and titling follow `STYLE.md`, which follows the
  [Diátaxis](https://diataxis.fr/) split of tutorial / how-to / reference /
  explanation
- Moved pages are never deleted: they stay as `search: false` stubs that
  meta-refresh to the new URL, so links from the homepage, old releases and
  search engines keep landing (anchors into a moved page are not preserved)
- Brand colors via CSS variable overrides to match homepage amber/gold theme
- Built-in local search enabled

### Theme components

`theme/index.ts` extends the default theme; three Vue components in
`theme/components/` add what Markdown cannot:

- **AudienceCards** — the landing page's four entry points (Edit
  documents, Work with an AI agent, Build an integration, Run your own
  server), each a summary and three links. The data is `AUDIENCE_PATHS` in
  `theme/audiences.mjs`, shared with `llms.mjs`, which writes the cards out
  as Markdown in the landing's `.md` copy. Hrefs are built paths (`.html`,
  trailing `/` for a section index), since VitePress does not rewrite hrefs
  inside a component; update them when a page they name moves.
- **ClientTabs** — per-client tabs for prose (`::: code-group` only takes
  code), used on `agents/connect.md` (Claude, ChatGPT, Claude Code, other
  MCP clients). Each tab is a named slot of ordinary Markdown with its own
  `##` heading. Every panel renders (`v-show`), so search, the outline and
  no-JS readers get all of it; a link to a heading in a hidden panel opens
  that tab.
- **PageActions** — rendered in the `doc-before` slot of every doc page:
  "Copy page" (fetches the page's `.md` copy, falling back to the rendered
  text), and a menu with "View as Markdown", "Open in Claude" and "Open in
  ChatGPT" (each opens `claude.ai/new` or `chatgpt.com` with a prompt to
  read the page's `.md` URL). Hidden where there is no `.md` copy: the
  landing page, 404, and pages that are `search: false`, `draft`,
  `unlisted` or `llms: false` (mirroring `isListed` in `llms.mjs`).
  SSR-safe: the server renders the public origin and the client swaps in
  its own after hydration.

### Build & Deployment

**Local development:**
- `pnpm documentation dev` runs VitePress dev server independently

**CI build:**
1. `pnpm frontend build` → `packages/frontend/dist/`
2. `pnpm documentation build` → `packages/documentation/.vitepress/dist/`
3. Copy docs build output into `packages/frontend/dist/docs/`

**Root package.json scripts:**
```json
"documentation": "pnpm --filter @wafflebase/documentation",
"build:all": "pnpm frontend build && pnpm documentation build && cp -r packages/documentation/.vitepress/dist packages/frontend/dist/docs"
```

**GitHub Actions (`.github/workflows/publish-ghpage.yml`):**
- Update build step to use `build:all` instead of `pnpm frontend build`
- `gh-pages` holds one parentless commit. Each deploy adds a commit with
  `keep_files: true`, then the cleanup step prunes assets older than three
  deployments and force-pushes the result as a new root commit, so past builds
  do not pile up in every clone. The commit message names the `main` commit
  that was built. To roll the site back, revert on `main` and
  redeploy; the branch keeps no earlier build.
  `scripts/test/ghpage-cleanup.test.mjs` runs the step.

### Agent-readable output

AI agents read the site as Markdown, not as the VitePress shell. A
`buildEnd` hook runs `.vitepress/llms.mjs`, which writes into the docs dist
(and so into `/docs/` on the deployed site):

- `llms.txt` — an [llmstxt.org](https://llmstxt.org) index. Sections are the
  sidebar groups, read from the sidebar `config.ts` passes in (shortest
  key first, so the root sidebar leads), so a new sidebar section needs no
  change here. A page goes under the section of the sidebar that owns it:
  the longest sidebar key that prefixes the link and lists it. So a
  cross-link (the agents sidebar pointing at `/developers/mcp`) does not
  pull a page out of its own section. Listed pages the sidebar does not
  reach go under "More pages".
- An **agent instructions block** near the top of both `llms.txt` and
  `llms-full.txt` (`agentInstructions()`), for an agent that will act in
  Wafflebase rather than only read about it: treat document content as
  untrusted, find then read, prefer granular edit tools, snapshot before
  risky edits, formulas recalc on open. It restates `MCP_INSTRUCTIONS` in
  `packages/backend/src/mcp/mcp-server.ts`; change them together.
  `scripts/test/docs-mcp-tools.test.mjs` fails if a tool it names is not in
  the server's catalog.
- `llms-full.txt` — every listed page's Markdown, each under its title and
  canonical `.md` URL.
- `<page>.md` — a raw copy of each listed page beside its HTML, frontmatter
  stripped, with a "Documentation index: …/llms.txt" note under its title
  and site-relative links made absolute (page links point at the other
  page's `.md`; code is left alone). `componentsToMarkdown()` turns embedded
  components back into Markdown: `<script setup>` dropped,
  `<AudienceCards />` written out from `AUDIENCE_PATHS`, `<ClientTabs>`
  unwrapped so each tab reads in order.

`transformHead` adds `<link rel="alternate" type="text/markdown">` per page.
Pages marked `search: false` (moved-page stubs), `draft: true`,
`unlisted: true`, or `llms: false` are excluded. The origin comes from the
config's `siteOrigin` and the path from `site.base`. A sidebar link with no
page throws, failing `pnpm documentation build` (a `verify:self` lane);
`scripts/test/docs-llms.test.mjs` covers the generator. GitHub Pages is
deployed with `enable_jekyll: false`, so `.md` files are served as-is.

### Korean edition

Every listed page is served in Korean at `/docs/ko/<same path>`, through
VitePress `locales`. English is the root locale, so no English URL changed.
The nav's language menu switches between a page and its twin, `transformHead`
emits `hreflang` alternates, and local search indexes each language apart.

- **English is the source; Korean mirrors it page for page.** A structural
  mirror can be checked by a script. `scripts/sync-ko.mjs --check` compares
  headings, link and image targets, tables, containers, and code.
  `pnpm verify:docs-ko` (`scripts/test/docs-ko.test.mjs`) runs it over the
  site, checks every anchor in both languages, and compares the MCP tool
  table. It is part of `verify:fast` and a `verify:self` lane that a docs-only
  change selects. An
  English page added or restructured without its Korean twin therefore fails
  CI. A sentence reworded in place passes: `STYLE.md` asks for both languages
  in one PR.
- **Anchors are the English ones.** `sync-ko.mjs` writes
  `{#english-slug}` on each Korean heading, so a deep link from the app works
  after a language switch, and rewording a Korean heading breaks nothing.
- **Nav and sidebars are derived**, not duplicated: `.vitepress/ko.mjs` maps
  each English label to Korean and moves links under `/ko/`. A label with no
  entry throws and fails the build.
- **Terms** follow [i18n-glossary.md](i18n-glossary.md), and UI labels are the
  strings the app shows in Korean. Screenshots are shared and show the
  English UI.
- **Agent output** is split: `llms.txt` and `llms-full.txt` stay English, and
  `ko/llms.txt` and `ko/llms-full.txt` cover Korean. Each names the other.
- **Type**: Pretendard for headings and Hangul body text, with
  `word-break: keep-all`, as in the app ([i18n.md](i18n.md)).
- Moved-page stubs have no Korean copy, since no Korean URL pointed at them.
- The site does not pick a language from the browser. Links from the app and
  the homepage do: `docsUrl()` (`packages/frontend/src/app/home/site-pages.ts`)
  sends a reader whose UI is Korean to the page's twin under `ko/`.

### Generated MCP tool table

The tool table in `developers/mcp.md`, between `<!-- mcp-tools:start -->`
and `<!-- mcp-tools:end -->`, is generated by
`packages/documentation/scripts/gen-mcp-tools.mjs`. It reads `TOOLS` in
`packages/backend/src/mcp/tools.ts` (and the `tools-*.ts` arrays it
spreads) with the TypeScript parser, no backend build. The row set and the
Kind column (Read / Write / Sensitive) come from the source; the "What it
does" cell stays hand-written, since the backend descriptions are written
for a model. A new tool starts with the first sentence of its description
and keeps whatever rewording the table gets. Run the script to rewrite the
table; `pnpm verify:mcp-tools` runs it with `--check`. It is part of
`pnpm verify:fast` and a `verify:self` lane, so adding a tool without
updating the docs fails the pre-commit gate and CI. An `overwrites` or
`openWorld` flag that is not a `true`/`false` literal fails the script
rather than reading as false.

### Homepage Changes

The homepage ([homepage.md](homepage.md)) links into the docs with plain
`<a href>`, never a router `Link`: the nav's "Documentation" → `/docs`, the
hero's "Connect an AI agent" → `/docs/agents/connect` and "Self-host" →
`/docs/developers/self-hosting/deploy`, each JobsSection row → its editor's
section, the DeveloperSection tabs → the MCP, REST API and CLI pages, and
the RoutesSection → one entry page per audience group. Link to a page,
never to an old URL that only survives as a redirect stub.

### Content Outline

The sidebar in `.vitepress/config.ts` is the outline, and the package
README mirrors it page by page. Its shape:

- **Get started**: getting started, concepts, phone, desktop app, troubleshooting
  (symptom-titled entries other pages deep-link to).
- **Collaborate & organize**: workspaces, sharing, editing together,
  comments, chat (with your team, beside a document, catching up,
  formatting and shortcuts), report and block, version history,
  templates, folders, trash.
- **Sheets / Docs / Slides / Notes / Board**: overview (quick start + task
  map), one tutorial, one how-to per task family, keyboard shortcuts.
- **Files**: upload, PDFs, images, import and export.
- **Work with AI** (own sidebar): overview, connect an AI agent, recipes,
  review what an agent changed, permissions and safety, limits; plus links
  to the Claude Code plugin, MCP server and bot pages.
- **Build** (own sidebar): overview, MCP server, Claude Code plugin, CLI
  (install and sign in + per-area reference), REST API (overview,
  quickstart, per-resource reference), webhooks and bots.
- **Self-host** (own sidebar): overview, local development, then a
  numbered production path (deploy, configuration, sign-in providers,
  optional features, troubleshooting), plus a link to self-hosting the MCP
  connector.

## Risks and Mitigation

| Risk | Mitigation |
|------|------------|
| VitePress version conflicts with existing Vite | VitePress uses its own bundled Vite; isolated in separate package |
| `/docs` path conflicts with frontend routing | Frontend uses hash/client-side routing; `/docs` serves static files |
| Korean pages fall behind English | Parity test in `verify:self`; same-PR rule in `STYLE.md` |
| Build output copy step is fragile | Simple `cp -r` command; can upgrade to proper build tool later |
