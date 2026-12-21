# Homepage and docs for three audiences — Todo

Paired with [`20261221-homepage-docs-audiences-lessons.md`](20261221-homepage-docs-audiences-lessons.md).

## Goal

Rework the marketing homepage and the documentation site so that they
lead with Wafflebase's sharpest strength (people and AI agents editing
the same live document, on servers you own) and route each of three
audiences (everyday editors, agent users, developers and self-host
operators) to the right docs.

Decisions (2026-12-21):

1. Hero leads with people and agents together. Shipped first as "Your team
   and its AI agents, in the same live document, on servers you own."; cut
   to "Office for your team / and its agents" after review (too long).
2. Comparisons with other suites live on separate marketing pages,
   linked from the footer. The docs keep `STYLE.md`'s no-comparison rule.
3. Hero carries three CTAs: Start a workspace, Connect an AI agent,
   Self-host.

Research (competitor homepages, docs IA, agent docs, internal audit) was
done in the session that opened this task; its conclusions are below.

## Plan

Four parallel workstreams with disjoint file ownership.

### A. Homepage (`packages/frontend/src/app/home/`)

- [x] Hero: new headline and subhead (no eyebrow, per DESIGN.md); three CTAs;
      deploy-modes line
- [x] Agents section: "works with" client row, prompt examples, three trust
      points; ChatGPT link goes to `agents/connect`, not the developer page
- [x] Merge Features, Use cases, Interop, Why and Apps into fewer sections;
      Forms is a first-class job
- [x] "Own it" section: open source + self-host + honest numbers strip
- [x] "What do you want to do?" table routing to the three docs paths
- [x] Section count 11 → 8 or fewer; English and Korean copy

### B. Comparison pages

- [x] Separate pages comparing Wafflebase with Google Workspace,
      ONLYOFFICE and Notion; fair, dated, no unverifiable claims
- [x] Linked from the footer; served by plain GET (not SPA-only)

### C. Docs information architecture (`packages/documentation`)

- [x] Top nav grouped by audience: Use Wafflebase, Work with AI, Build,
      Self-host (URLs stay stable)
- [x] Docs landing page: four audience cards, then popular tasks
- [x] `STYLE.md` names three audiences; `audience` frontmatter on pages
- [x] Site description in `config.ts` covers forms, chat and agents
- [x] Agents: Connect page with per-client tabs; Claude Code plugin reachable
      from the agents sidebar; no duplicate MCP pages
- [x] Developers overview leads with a "choose your integration" ladder and
      lists the Forms CLI and API pages
- [x] "Automate this" tips on the Sheets, Docs, Slides, and Board overviews

### D. Docs for agents

- [x] Per-page "Copy page / View as Markdown / Open in Claude / Open in
      ChatGPT" menu in the VitePress theme
- [x] `llms.txt` gains an instructions block for agents
- [x] MCP tool table generated from the backend tool registry, with a
      check that fails when it drifts

### Wrap-up

- [x] Integration: component tags out of the `.md` copies, sidebar-owner
      sections in `llms.txt`, card links tested
- [x] Share card, meta tags, design docs (`homepage.md`, `docs-site.md`)
- [x] `pnpm verify:fast`, docs build, frontend build, chunk gate
- [x] `/self-review` (round 1 clean; Impeccable harden/clarify/polish fixed)
- [x] Before → After phone screenshots for the homepage
- [x] One PR (#1343)

## Review

- Four agents ran in parallel on disjoint files (homepage, comparison
  pages, docs IA, agent-readable docs); a fifth updated the design docs.
  Integration fixed two seams between C and D (see lessons).
- Homepage: 11 → 8 sections. The facts ledger states only true figures
  (440+ functions, 6 editors, 45+ agent tools, 23 slide themes); a scripts test
  fails if the MCP catalog drops below the stated tool count.
- Agent trust copy follows `agents/limits.md`: agents have no cursor or
  presence, so the page says edits "arrive live", not "you see its cursor".
- Comparison pages correct the old homepage table: Google now ships
  Workspace MCP servers, so MCP is "Yes" for both.
- Chunk gate: main was already at 348; `compare-page` is the one new lazy
  chunk, so the cap moved to 353 with a measured reason.
- Not done here: a scripted agent run inside the live demo, and agent-doc
  screenshots. Both need a running stack and recorded media.
