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
