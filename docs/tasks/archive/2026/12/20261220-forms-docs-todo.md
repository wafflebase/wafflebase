# Forms user guide on par with the other editors

Forms had two pages (`forms/index.md`, `forms/collect-responses.md`) while
every other editor has an overview, how-tos, a tutorial, keyboard shortcuts,
and CLI/API reference pages. Forms was also missing from the top nav, the
README catalog, and the shared pages (concepts, templates, version history,
phone, troubleshooting), and the REST docs said `form` can't be created or
have revisions, which the code allows.

## Tasks

- [x] A. Split the builder out of `forms/index.md` (Overview anatomy) into
  build / sections-and-branching / themes / date-and-time how-tos
- [x] B. Fix and slim `collect-responses.md`; add `review-responses.md` and
  `keyboard-shortcuts.md`
- [x] C. Tutorial: run an event sign-up form with limited seats
- [x] D. `developers/cli/forms.md`, `developers/api/forms.md`; fix
  `api/documents-and-folders.md` (create type, revisions); webhooks note
- [x] E. Cross-cutting pages: start/*, templates, version history, comments
- [x] Integrate: sidebar + nav in `.vitepress/config.ts`, README catalog,
  cross-links, docs build
- [x] verify:fast, self-review (1 round, clean)
- [x] PR #1333

## Review

