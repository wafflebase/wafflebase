# Docs llms.txt — Lessons

Todo: [20261220-docs-llms-txt-todo.md](./20261220-docs-llms-txt-todo.md)

## Lessons

- **Splitting a line on code spans hides links whose text is code.**
  ``[`docs move`](/developers/cli/documents)`` survived the first rewrite
  because the split cut the link in half. Park code spans behind
  placeholders, rewrite, then restore.
- **Same-page anchors lose their page once concatenated.** `#notes` is fine
  in `documents.md` but ambiguous in llms-full.txt; the full file rewrites
  anchors to `<page>.md#notes`.
