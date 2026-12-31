# Template improvements — the gaps wave 1 surfaced

Follow-up to [wave 1](../archive/2026/12/20261220-template-wave1-todo.md): fix what building
and publishing 34 seeds exposed, in one PR, with parallel agents on
disjoint files. Design docs are integrated centrally at the end.

## Tasks

- [x] A. e2e safety: refuse to run DB suites against the dev database
- [x] B. Offline doc thumbnails; every kind publishes through
      `sync:templates`, `register:templates` deleted
- [x] C. Sheet seed format: column widths + conditional formats, applied to
      the existing sheet seeds (status colours, moving Gantt bars)
- [x] D. Thumbnail quality: sheet framing crops to content; board/slides
      offline renders load the theme fonts
- [x] E. Forms: multi-branch forms in the spec walker, slot time zone
      handling, file-question gap assessed
- [x] F. Metrics: gallery view → "Use template" conversion per listing
- [x] G. Taxonomy v3 (HR, sales/ops leaves) + re-categorise seeds
- [x] Docs: scaling/gallery design docs current, wave-1 task docs archived
- [x] Integrate, re-render all thumbnails, verify, self-review (3 rounds) — PR next

## After merge (operator)

- [ ] Deploy, then `sync:templates --adopt` for the 12 hand-published
      sheet/board listings and the 4 doc listings. The deploy half is done
      (v0.7.1 and later). The sync is not, checked 2026-12-31: production
      still lists SWOT analysis, NPS Survey and others under their categories
      from before taxonomy v3. v0.7.1 handed the same step to this task.

## Review

- Seven parallel agents plus a docs integrator; file ownership pre-split,
  design docs integrated centrally.
- `render:thumbnails`: 76 rendered, 0 skipped, 0 failed, byte-identical
  across runs; `register:templates` deleted.
- Backend 5745 tests, frontend 1580 (touched areas), tsc and lint clean.
- Trade-offs kept: wide, short sheets show empty rows rather than cropped
  columns; board body text uses the text engine default face; view counts
  are best-effort; file-upload questions assessed, not built.
