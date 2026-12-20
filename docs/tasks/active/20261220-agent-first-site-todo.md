# Agent-first homepage and docs

PR #1326 shipped the authoring tools the agent-first plan needed first
(templates, sheet formatting and charts, deck building, comment review,
"via <app>" attribution; 47 MCP tools). The homepage still talks about
safety more than outcomes, and agent docs live under Developers only.

## Plan

- [ ] Docs IA: top-level "AI agents" section (what agents can do, connect
      per client, recipes, review agent changes, security and permissions,
      limits); developers/mcp.md stays the tool reference; docs home and
      nav point at it.
- [ ] Agent-readable docs: `llms.txt`, `llms-full.txt` and a `.md` copy of
      every docs page in the build output.
- [ ] Homepage: agents section shows outcomes (prompt → result) and moves
      up; nav "Agents" link; comparison table gains agent rows.
- [ ] Merge, verify (docs checks/build, home tests, frontend build), visual
      check, self-review, PR.

## Constraints

- Claims must match what ships: Claude directory listing is live; ChatGPT
  is in review (custom MCP server until approved).
- The new tools need the backend image deployed; do not claim them as live
  on wafflebase.io before the devops pin lands.
- No third-party logos.

## Review

(fill in after the PR)
