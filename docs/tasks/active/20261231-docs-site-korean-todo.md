# Docs site in Korean

**Goal:** every page of the documentation site is also available in Korean at
`/docs/ko/…`, with a language switch, and stays in step with English.

**Done when:** all 114 listed pages have a Korean twin, the parity test and
`pnpm documentation build` pass, and the pages are checked in a browser on
desktop and phone.

## Decisions

- VitePress `locales`: English stays at the root, so no URL changes. Korean
  mirrors it page for page under `packages/documentation/ko/`.
- Korean headings carry the English anchors, so `#…` links from the app and
  the homepage keep working in either language.
- Nav and sidebars are derived from the English config (`.vitepress/ko.mjs`);
  a missing label fails the build.
- UI labels come from the app's own Korean message tables; terms from
  `docs/design/i18n-glossary.md`.
- `llms.txt` stays English-only; Korean gets `ko/llms.txt`.
- Moved-page stubs get no Korean copy: no Korean URL ever pointed at them.
- Screenshots stay shared and show the English UI.

## Plan

- [x] Locale config, theme strings, Korean type, per-language agent indexes
- [x] `scripts/sync-ko.mjs`: anchors, links, container titles, parity check
- [x] Translate all pages
- [x] Second pass with the `revise-korean` skill from the second-brain repo
- [x] `scripts/test/docs-ko.test.mjs`; llms tests for the Korean index
- [x] README, STYLE.md, `docs/design/docs-site.md`
- [x] Build, link check, browser check (desktop, phone, search, switch)
- [x] Self-review (2 rounds, clean) and PR

## Found on the English pages, not fixed here

The translators compared the pages with the app's source. Both languages carry
these until they are fixed together:

- `start/troubleshooting.md`, `notes/write-and-format.md`: say an uploaded
  `.md` never becomes a note; UTF-8 Markdown up to 4 MB does.
- `start/phone.md`: says Sheets and Notes have no export on a phone.
- `start/concepts.md` and `start/getting-started.md` disagree on whether a new
  workspace opens on Chat or Documents, and whether chat is on.
- `slides/add-content.md`, `slides/index.md`, `slides/present.md`: phone limits
  on slide duplicate, delete, reorder, and speaker notes look out of date.
- `slides/animations.md`: omits "Advance on click" and "After (s)".
- `board/draw.md`, `board/index.md`: pen picker and dock labels look out of date.
- `collaborate/workspaces.md`: **Save** next to a field is one **Save changes**.
- `developers/api/content.md`: comments also work on `slides`.
- `developers/webhooks.md`: the old secret's 24 hours is only the default.
- Search scope on `start/troubleshooting.md`, and a few renamed upload labels.
