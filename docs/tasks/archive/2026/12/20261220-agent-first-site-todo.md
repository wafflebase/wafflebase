# Agent-first homepage and docs

PR #1326 shipped the authoring tools the agent-first plan needed first
(templates, sheet formatting and charts, deck building, comment review,
"via <app>" attribution; 47 MCP tools). The homepage still talks about
safety more than outcomes, and agent docs live under Developers only.

## Plan

- [x] Docs IA: top-level "AI agents" section (what agents can do, connect
      per client, recipes, review agent changes, security and permissions,
      limits); developers/mcp.md stays the tool reference; docs home and
      nav point at it.
- [x] Agent-readable docs: `llms.txt`, `llms-full.txt` and a `.md` copy of
      every docs page in the build output.
- [x] Homepage: agents section shows outcomes (prompt → result) and moves
      up; nav "Agents" link; comparison table gains agent rows.
- [x] Merge, verify (docs checks/build, home tests, frontend build), visual
      check, self-review, PR. (#1331)

## Constraints

- Claims must match what ships: Claude directory listing is live; ChatGPT
  is in review (custom MCP server until approved).
- The new tools need the backend image deployed; do not claim them as live
  on wafflebase.io before the devops pin lands.
- No third-party logos.

## Review

Three parallel agents (docs section, llms.txt, homepage), merged in
`feat/agent-first-site` without conflicts.

- Docs: top-level "AI agents" nav + sidebar with overview, connect,
  recipes (6), review, security, limits. developers/mcp.md is now "Use the
  MCP server" (tool reference) and links the new section; docs home links it.
- Agent-readable docs: the docs build writes /docs/llms.txt (sections from
  the sidebars), /docs/llms-full.txt and a raw .md per page, with
  rel=alternate head links; scripts/test/docs-llms.test.mjs (9).
- Homepage: agents section third, outcome cards (meeting notes → plan,
  CSV → budget sheet with chart, doc → deck), safeguards, "Add to Claude"
  and "See what agents can do"; nav "Agents"; two honest comparison rows
  (agents co-edit: both ✓; self-hosted MCP server: Wafflebase only).

Verification: home tests 112, docs build + llms test + doc checks, frontend
build, visual check of the built homepage (desktop, dark).
