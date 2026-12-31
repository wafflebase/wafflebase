# Default language of the public gallery

Ten Korean official forms went public on 2026-12-31. The gallery opened on every
language, so an English reader met forms they cannot use on its first page.

Design: [template-catalog-scaling.md](../../../../design/template-catalog-scaling.md)
§1.2, "Locale: as implemented".

## Plan

- [x] Failing tests: public gallery, featured row, workspace gallery unchanged
- [x] `defaultTemplateLocale`: English unless the UI or the browser says Korean
- [x] Look at the gallery with production's listings, English and Korean
- [x] Design docs, and the v0.7.5 rollout record

## Decisions

- **A Korean reader starts on every language, not on Korean.** 76 of the 86
  public templates are English only; filtering to Korean would hide them.
- **The browser's language counts, unlike for the UI.** The app stays in English
  until Korean is picked, so most Korean visitors have an English UI.
- **The API and MCP are unchanged.** Agents look for these forms by name, and an
  English-language client may be working for a Korean speaker.

## Review

English reader, first page: 3 Korean forms before, none after. A Korean browser
and a Korean UI both still show everything.

Known limits: an English reader who searches for a Korean title finds nothing
until they change the language filter, and the choice is not remembered.
