# Template pipeline — Track B enablers

Track B of [catalog expansion](20261220-template-catalog-expansion-todo.md):
the pipeline work that makes seeds cheaper and safer to add. One PR,
parallel agents on pre-split files; design docs integrated centrally.

## Tasks

- [x] B1 `template-author` project skill: brief → seed → gates → render →
      separate vision reviewer → batch PR (rubric + reviewer prompt)
- [x] B3 Node formula evaluation for sheet seeds: one generic test that
      every cached value equals its evaluation; hand-derived totals go
- [x] B4 `locale` + `familyKey` on `TemplateSeed` and `TemplateListing`
      (migration, `CARD_FIELDS`, sync, browse `locale` filter, gallery UI)
- [x] B5 `near-duplicate.spec` + allow list; order pin derived from a
      generated snapshot instead of a hand-kept list
- [x] B7 Provenance: per-seed asset list (URL + license), gate failing on
      an unlisted asset, README Attribution section
- [x] Engine fix found by B3: `# Template pipeline — Track B enablers

Track B of [catalog expansion](20261220-template-catalog-expansion-todo.md):
the pipeline work that makes seeds cheaper and safer to add. One PR,
parallel agents on pre-split files; design docs integrated centrally.

## Tasks

- [x] B1 `template-author` project skill: brief → seed → gates → render →
      separate vision reviewer → batch PR (rubric + reviewer prompt)
- [x] B3 Node formula evaluation for sheet seeds: one generic test that
      every cached value equals its evaluation; hand-derived totals go
- [x] B4 `locale` + `familyKey` on `TemplateSeed` and `TemplateListing`
      (migration, `CARD_FIELDS`, sync, browse `locale` filter, gallery UI)
- [x] B5 `near-duplicate.spec` + allow list; order pin derived from a
      generated snapshot instead of a hand-kept list
- [x] B7 Provenance: per-seed asset list (URL + license), gate failing on
      an unlisted asset, README Attribution section
-referenced formulas never recalculated
- [ ] Integrate, update design docs, verify, self-review — PR

## Review

- Five parallel agents (B1, B3, B4, B5, B7) on pre-split files in one
  checkout, plus a sixth for the engine bug B3 surfaced; design docs,
  README and the order-pin removal integrated centrally.
- B3 found that `toSrefs` kept `# Template pipeline — Track B enablers

Track B of [catalog expansion](20261220-template-catalog-expansion-todo.md):
the pipeline work that makes seeds cheaper and safer to add. One PR,
parallel agents on pre-split files; design docs integrated centrally.

## Tasks

- [x] B1 `template-author` project skill: brief → seed → gates → render →
      separate vision reviewer → batch PR (rubric + reviewer prompt)
- [x] B3 Node formula evaluation for sheet seeds: one generic test that
      every cached value equals its evaluation; hand-derived totals go
- [x] B4 `locale` + `familyKey` on `TemplateSeed` and `TemplateListing`
      (migration, `CARD_FIELDS`, sync, browse `locale` filter, gallery UI)
- [x] B5 `near-duplicate.spec` + allow list; order pin derived from a
      generated snapshot instead of a hand-kept list
- [x] B7 Provenance: per-seed asset list (URL + license), gate failing on
      an unlisted asset, README Attribution section
- [x] Engine fix found by B3: `# Template pipeline — Track B enablers

Track B of [catalog expansion](20261220-template-catalog-expansion-todo.md):
the pipeline work that makes seeds cheaper and safer to add. One PR,
parallel agents on pre-split files; design docs integrated centrally.

## Tasks

- [x] B1 `template-author` project skill: brief → seed → gates → render →
      separate vision reviewer → batch PR (rubric + reviewer prompt)
- [x] B3 Node formula evaluation for sheet seeds: one generic test that
      every cached value equals its evaluation; hand-derived totals go
- [x] B4 `locale` + `familyKey` on `TemplateSeed` and `TemplateListing`
      (migration, `CARD_FIELDS`, sync, browse `locale` filter, gallery UI)
- [x] B5 `near-duplicate.spec` + allow list; order pin derived from a
      generated snapshot instead of a hand-kept list
- [x] B7 Provenance: per-seed asset list (URL + license), gate failing on
      an unlisted asset, README Attribution section
-referenced formulas never recalculated
- [ ] Integrate, update design docs, verify, self-review — PR

## Review

 on single-cell refs, so `=$A$2+1` was
  never recalculated after A2 changed (both stores, cross-sheet edges too).
  Fixed at the root in its own commit; the helper's workaround was removed.
- Integration fixes: `familyOf` duplicated `seedFamilyKey` (folded);
  language names moved from the message tables to `LOCALE_NAMES` (the
  i18n coverage test rejects identical en/ko strings).
- `verify:self` green apart from entropy, whose failures were the
  untracked new files and two output file names written as paths.

## Follow-ups (not in this PR)

- ko→en `familyKey` fallback in browse (needs `DISTINCT ON` or a two-step
  query under keyset paging); locale picker in the publish form;
  `familyKey` in the listing view for "also in English".
- Font license gate for seeds: a frontend test against
  `FONT_CATALOG_DATA` over the `template:dump` output.
- Cross-sheet refs with quoted sheet names key inconsistently
  (`'My Sheet'!A1` vs `MY SHEET!A1`); `INDIRECT("$A$1")` does not
  resolve absolute text.
- Per-page review images exist only for slides; other kinds are
  reviewed from their cover.
