# Branded Loader — Lessons

Todo: [20261204-branded-loader-todo.md](20261204-branded-loader-todo.md)

## Lessons

- A dialog whose first control is a selected tab gets a focus-visible ring
  on top of its selected fill when it opens. Move initial focus to the
  dialog itself (`onOpenAutoFocus` → focus the content, `outline-none`) and
  check the frame does not take the ring instead.
- Moving a test's subject into a tabbed panel changes its tab order: a test
  about one section should render that section, not the whole page.
- Placing a help link: decide whether it is a setting or help before
  choosing the surface. Docs went sidebar → account menu on review.
- When the local app hangs on "Loading…" with the API pending, count open
  app tabs before suspecting the change: per-tab streams exhaust Chrome's
  six connections per host.

## Self-review

- Round 1: blocked on correctness + blast-radius (3 findings, one cause):
  `?settings=` push/replace minted a new `location.key`, which re-lands the
  chat `?at=` anchors (`useAnchorParam`, chat `targetKey`). Fixed by moving
  the open state into memory (`AccountSettingsProvider`); user chose this
  over flagging the navigation for every `location.key` consumer.
- Lesson: before putting UI state in the URL, grep `location.key` — in this
  app a search-param change is a navigation, and some effects key on it.
- Round 2: clean (no blocking findings). Took the cheap non-blocking ones
  before the PR: `useId` for the settings ids (dialog over `/settings`
  duplicated them), close on pathname not key (self-correcting replaces
  closed it), stop the pour under reduced motion, drop dead
  `isSettingsSection`, docs URL trailing slash, two stale design docs.
