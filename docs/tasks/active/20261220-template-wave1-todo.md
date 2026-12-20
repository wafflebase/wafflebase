# Template wave 1 — 34 sheet, form and board seeds

Step 1 of [the catalog expansion plan](20261220-template-catalog-expansion-todo.md):
broaden the gallery where Canva is thin (Sheets 474, no Forms gallery) and
where boards are our native type. Every template original (catalog README).

## Split (parallel agents, disjoint files)

- [x] Renderer: offline sheet + board thumbnails in `render:thumbnails`
      (extract from sheet-view / board-view), so authors can see their work
      and `sync:templates` can publish these kinds headlessly
- [x] `sheet/trackers.ts` (7): expense report, inventory, attendance,
      employee timesheet, OKR tracker, habit tracker, CRM pipeline
- [x] `sheet/planning.ts` (7): project timeline, purchase order, P&L,
      decision matrix, event budget, savings goal, grade book
- [x] `form/more.ts` (8): RSVP, job application, training feedback, NPS,
      workshop sign-up, bug report, leave request, volunteer sign-up
- [x] `board/frameworks.ts` (6): SWOT, business model canvas, Eisenhower,
      stakeholder map, RACI, customer journey map
- [x] `board/diagrams.ts` (6): flowchart, mind map, kanban, org chart,
      timeline, moodboard
- [x] Design polish: each author renders thumbnails and runs an Impeccable
      polish pass (hierarchy, spacing, colour, type) before handing back
- [x] Integrate, contact sheet review, verify:fast, self-review (3 rounds) — PR next

## Review

- 34 seeds landed (76 total). `render:thumbnails`: 72 rendered, 4 doc seeds
  skipped, 0 failed. Contact sheets reviewed for all 34.
- Renderer: sheet and board thumbnails now render offline (extracted from
  the editors, one conversion path shared with revision preview); routing
  moves sheet + board to `sync:templates`, leaving only doc on
  `register:templates`.
- Diagram boards use real `connector` elements bound at both ends and
  `shape` elements (diamond, terminals, milestones); `boards.spec.ts` now
  allows both and checks every connector is attached to elements on the
  board.
- `sync:templates` writes its seed record before publishing (an interrupted
  first publish resumes) and leaves a listing published elsewhere alone
  unless run with `--adopt`.
- "Business model canvas" renamed "Business model board"
  (`board-business-model`): the layout is ours, the name is Strategyzer's.
- Known gaps: sheet seeds have no conditional formats or column widths, so
  status words carry no colour and timeline bars are static fills; board
  text renders in the fallback sans offline (Inter is fetched from Google
  Fonts, which the harness blocks).
