# Docs llms.txt — Todo

Make the docs site easy for AI agents to read: an llms.txt index, one
concatenated Markdown file, and a raw `.md` copy of every page, all built
into the docs dist so they ship at `https://wafflebase.io/docs/`.

Lessons: [20261220-docs-llms-txt-lessons.md](./20261220-docs-llms-txt-lessons.md)

## Plan

- [x] Generator `packages/documentation/.vitepress/llms.mjs` (Node ESM, no deps)
- [x] `buildEnd` hook writes `llms.txt`, `llms-full.txt`, `<page>.md`
- [x] Sections come from the resolved sidebar (root sidebar first); listed
      pages off the sidebar go under "More pages"
- [x] Skip `search: false` stubs, `draft`, `unlisted`, `llms: false`
- [x] Absolute links in the copies; page links point at the `.md`; code untouched
- [x] `transformHead` adds `<link rel="alternate" type="text/markdown">`
- [x] A sidebar link with no page fails the build
- [x] `scripts/test/docs-llms.test.mjs` (planted tree + real pages)
- [x] Mention in `developers/mcp.md`, package README, `docs/design/docs-site.md`

## Review

- `pnpm documentation build`: 95 pages listed in 13 sidebar sections plus
  "More pages" (the landing page); 885 absolute links in llms-full.txt, all
  resolving to files in dist.
- `node --test scripts/test/docs-llms.test.mjs`: 9 pass.
- `pnpm verify:doc-links`, `verify:docs-paths`, `verify:doc-index`,
  `lint:scripts`: pass.
