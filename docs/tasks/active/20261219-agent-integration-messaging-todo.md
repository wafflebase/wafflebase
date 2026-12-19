# Agent integration messaging (homepage + docs)

Wafflebase is now published in the Claude connector directory
(https://claude.ai/directory/wafflebase) and in review for the ChatGPT plugin
directory, but the homepage never mentions AI agents beyond "REST API and
CLI", and the MCP docs still describe pre-directory setup paths.

## Plan

- [x] Docs: `developers/mcp.md` — Claude: directory first (Browse connectors →
      Wafflebase → Connect), custom connector URL as the fallback. ChatGPT: the
      current path (chatgpt.com/plugins → Add → Add custom MCP server), no
      directory claim until approved.
- [x] Docs: `index.md` — a short "Use with AI agents" section and an MCP link
      in Next steps; `developers/index.md` stays consistent.
- [x] Homepage: new section ("Works with your AI assistant") before the
      Developer section — one sign-in, read-only by default, asks before
      destructive actions, edits merge with people (CRDT); CTAs to the Claude
      directory and the MCP docs. Text only, no third-party logos. en + ko.
- [x] Homepage: hero sub and site meta description mention AI agents.
- [x] Tests for the new section; docs-links test covers new links.
- [x] verify:fast, frontend build, visual check of the section (light/dark
      at desktop width). Phone width not checked by screenshot; the points
      fall to one column below 640px by CSS.

## Constraints

- No claim that Wafflebase is in the ChatGPT directory (still in review).
- No Claude/ChatGPT logos (trademark); names as text only.

## Review

Done with two parallel agents (docs, homepage) in one worktree, disjoint
files, orchestrator commits.

- Docs: Claude now leads with the directory (custom connector kept as the
  self-hosted fallback); ChatGPT uses the verified chatgpt.com/plugins path
  and says only that a directory listing is in review. Docs home gained
  "Work with AI agents". verify:doc-links/docs-paths/doc-index and the docs
  build pass.
- Homepage: `AgentsSection` (`#agents`) before the Developer section, en+ko,
  "Add to Claude" → claude.ai/directory/wafflebase, secondary → MCP docs. No
  eyebrow (DESIGN.md forbids it), no logos, no transcript (would be new UI).
  Hero sub and index.html meta/OG/Twitter descriptions mention AI agents.
  104 home tests, eslint, frontend build pass; checked dark and light at
  desktop width.
