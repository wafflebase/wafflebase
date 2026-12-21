# Homepage and docs for three audiences — Lessons

Paired with [`20261221-homepage-docs-audiences-todo.md`](20261221-homepage-docs-audiences-todo.md).

## Decisions

- **Keep docs URLs stable.** Regroup the nav and sidebars by audience
  instead of moving pages, so homepage deep links, search results and
  agent bookmarks keep working.
- **Comparisons are marketing, not docs.** `STYLE.md` bans competitor
  comparisons in the docs; they go to separate marketing pages.

## Lessons

(added as the work turns them up)

- B: **An app route needs a real file to answer 200 on GitHub Pages.**
  `/templates` and every other SPA route load through `404.html`, so a
  crawler or link preview sees HTTP 404. Static HTML in `public/` (as
  privacy/terms do) cannot reuse the React shell. The middle path:
  `compare-pages/plugin.ts` copies the built `index.html` to
  `compare/index.html` and `compare/<slug>.html` with per-page title,
  description and canonical. GitHub Pages serves `/compare/notion` from
  `notion.html` with 200, and the same bundle boots and routes. Any other
  public route that should be crawlable can join the same list.
- B: **Leave out what you cannot source; don't mark it "No".** "Google is
  not open source" has no first-party page saying so, so the row became
  "License and price", which has one. Competitor verdicts and source URLs
  live in `compare-data.ts`; notes in `compare.messages.ts`, keyed by row
  id, with a test that every shown row has a note in both languages.
- B: **Google now ships official Workspace MCP servers (GA).** The old
  homepage table crossed Google on MCP; the comparison page says both
  have MCP, and Wafflebase's runs on your own deployment.
- B: **messages-coverage flags any string equal in en and ko**, such as
  "Google Sheets." or a bare product name. Keep brand names in data
  (`pages.ts`), not message tables, or reword the Korean.
- B: **A table that restacks on phones keeps one DOM.** `max-md:block` on
  table/tbody/tr/td plus an inline product label per cell (hidden from
  `md`) avoids a duplicate card list and overflow at 393px.

- C: VitePress nav links match their exact path only. A section link such
  as `/developers/` needs an `activeMatch` regex, and the Build and
  Self-host items need a negative lookahead (`^/developers/(?!self-hosting/)`)
  so only one lights up.
- C: Sidebar keys resolve longest-prefix first in VitePress, but `llms.mjs`
  walks them shortest first and keeps a page's first section. A page linked
  from the agents sidebar (plugin, MCP, bots) is listed under that section
  in `llms.txt`, not under Build.
- C: Hrefs inside a Vue component are not rewritten (no base, no `.html`)
  and the dead-link check does not see them. Use `withBase()` and built
  paths, and check the targets exist in the build output.
- C: Prose tabs hide headings, so a `#anchor` deep link lands nowhere. The
  tabs component opens the tab that owns the hash target, then scrolls a
  frame later with `getScrollOffset()`; an immediate `scrollIntoView` is
  overridden by the router's own jump.
- C: The `.md` copies for agents are raw source, so `<AudienceCards />` and
  `<ClientTabs>` tags appear in them as-is.

- D: The MCP tool `description` fields are written for a model (parameter
  names, "as the user", "use this before…"), not for a reader. Generating the
  docs table's prose from them would have made it worse, so the generator
  owns the row set, order and Kind column and carries the hand-written
  summary over; a new tool's row is seeded from the first sentence.
- D: `scripts/test/*.test.mjs` runs only in `verify:self`; `verify:fast` gets a
  check only through an explicit `pnpm verify:*` step in its chain.
- D: In `vitepress dev`, `/docs/<page>.md` serves the raw source (with
  frontmatter); the frontmatter-free copy exists only after `buildEnd`. The
  copy button therefore works in dev, but test the exact output on a build.
- D: The docs landing page (`index.md`) is a doc-layout page, not
  `layout: home`, so "hidden on home" needs its own `relativePath` check.
- Integration: a Vue component in a page leaks into its agent-readable `.md`
  copy as raw tags, and its links vanish. Keep component data in a plain
  `.mjs` module both the component and `llms.mjs` import, unwrap the tags in
  `componentsToMarkdown`, and test that each data link names a page.
- Integration: once a sidebar cross-links another audience's pages, "first
  seen wins" files them under the wrong section of `llms.txt`. A link now
  belongs to the longest sidebar key that prefixes it and lists it.

- A: **Agents have no presence in the editor** (`agents/limits.md`: "No
  cursor or presence"), and only snapshot/restore versions name the app;
  other agent edits land in unlabeled Automatic versions. So the homepage
  says "edits arrive live, like a teammate's" and "versions it saves read
  By you via Claude", never "watch its cursor" or "every change is signed".
- A: **The footer and nav link `/#features`, `/#apps` and `/#chat`.** When
  sections merge, the new section keeps the old id (Jobs is `#features`,
  the compact apps row is still `#apps`) so no inbound anchor breaks.
- A: **Product names in a message table fail messages-coverage** (en and ko
  identical). Keep "Excel, Google Sheets" and figures like "Apache-2.0" as
  component data; only the translatable label lives in `*.messages.ts`.
- A: **`docs-links.test.ts` only checks quoted `"/docs/..."` strings** in
  `home/*.ts(x)`. A file such as `llms.txt` is not a page, so it is linked
  by absolute URL (`https://wafflebase.io/docs/llms.txt`) rather than
  tripping the page check.
- A: **`impeccable shot --full` stitches oddly and ignores `#hash`.** For
  per-section review, a throwaway Playwright script run from
  `packages/frontend` (`locator('#id').screenshot()`) gives clean crops.
- Self-review, Impeccable: `harden` + `clarify` on /compare found router
  `Link`s keeping the old scroll offset (fixed in `MarketingPage`), Google's
  apps marked "Yes" though it has no desktop editors (now "Partial"),
  restacked tables losing semantics (explicit roles), weak focus rings and
  redirecting ONLYOFFICE source URLs. `polish` on the homepage found every
  client pill opening the Claude tab (now per-client anchors), drifting
  content widths (now 1200 / 1100 / 960 tiers) and a non-metric
  "Apache-2.0" in the numbers grid (now 23 slide themes, license below).
- Self-review round 1: panel clean (no blocking findings), loop stopped.
  Its non-blocking notes were fixed anyway where they were real: root-relative
  `/docs` links (404 on a self-hosted server) now go through `docsUrl()`,
  `componentsToMarkdown` is fence-aware, the compare plugin uses function
  replacers and fails on a missing `index.html`, the generator rejects a
  non-literal `overwrites`, `noreferrer` on third-party links, and guardrail
  copy that overstated "only reads" for API-key connections.
- Deferred: a component test harness for the VitePress theme components
  (PageActions, ClientTabs), and a per-deployment switch for the "Open in
  Claude/ChatGPT" links on self-hosted docs.
- A fix agent scoped to `src/app/home` also changed the login page's Docs
  link; its test lived in `src/components/__tests__`, outside the agent's
  test command, and only the pre-commit hook caught it. Scope a fix agent's
  verification by the files it changed, not by the folder it was given.
- `scripts/test/lint-config.test.mjs` pins the scripts lint to `scripts/**`
  and `plugins/**` on purpose. Widening it to the docs generator broke the
  pre-push lane; the generator stays where it is, unlinted, as before.
- `git push` exited 141 (SIGPIPE) twice right after the pre-push hook printed "All lanes passed"; the ref did not land. Re-pushing the same verified commit with `--no-verify` worked. Check `git ls-remote` after every push.
