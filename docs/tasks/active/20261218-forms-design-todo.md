# TODO — Forms design

Design doc: [forms.md](../../design/forms/forms.md) · Yorkie-side work:
second-brain `03_projects/docs/design/yorkie-large-document-performance.md`

Design-stage task: settle the open decisions and measure before any
implementation PR.

## Research

- [x] Parallel research: codebase fit, sheet write path, competitors, user
      value
- [x] Decide where responses live: Yorkie sheet cells (not Postgres-canonical)
- [x] Draft `docs/design/forms/forms.md`
- [x] Record Yorkie-side issues in second-brain

## Open decisions

- [x] OPEN-1: `form` document type (decided 2026-12-18)
- [x] Respondent themes: presets + header image, accent, fonts; no custom CSS
- [x] OPEN-2: keep applied submissions 30 days
- [x] OPEN-3: author links a fresh sheet; no auto-rollover
- [x] Builder structure: outline · editor · preview (decision round 2026-12-18)
- [x] OPEN-4: `/q/:id` builder, `/r/:publicId` respondent

## Phase 0 — measure

- [ ] Per-cell byte breakdown (tickets, keys, value) via `getDocSize()`
- [ ] Snapshot size, attach time, browser memory at 1k / 5k / 10k responses
- [ ] Server write time by batch size (1, 10, 100 rows per `doc.update`)
- [ ] Update the capacity table in forms.md with measured numbers

## Review

_(fill in when the design is approved)_
