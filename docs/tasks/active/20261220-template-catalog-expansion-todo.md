# Broaden the template catalog — plan

Research (2026-12-20, four parallel agents plus a direct Canva browse)
on how to widen the gallery beyond the 42 seeds (20 slides, 7 sheet,
4 doc, 2 note, 5 board, 4 form; work holds 55%; four taxonomy leaves are
empty). This plan feeds the grid and loop already designed in
[template-catalog-scaling.md](../../design/template-catalog-scaling.md);
it does not replace them.

## What the research says

**Canva, by type** (counts read from canva.com listing pages, 2026-12-20):

| Canva type | Templates | Ours | Read |
| --- | --- | --- | --- |
| Presentations | 20,145 | slides 20 | Their deepest shelf; we cannot win on volume, only on use-case coverage |
| Docs | 3,679 | doc 4, note 2 | Business/HR documents dominate: proposal, one-pager, invoice, letterhead, resume, report, checklist |
| Whiteboards | 5,282 | board 5 | Frameworks and diagrams: flowchart, SWOT, journey map, RACI, Eisenhower, BCG, Porter, BPMN, org chart, timeline |
| Sheets | 474 | sheet 7 | **Thin.** Trackers: attendance, inventory, timesheet, Gantt, P&L, CRM, OKR, decision matrix |
| Forms | no gallery (launched Oct 2025, leans on Jotform) | form 4 | **Open field** |

Canva also has ~5M templates overall, ~104 locales with local teams
designing for local holidays, and ~21k SEO listing pages
(`/[type]/templates/[use-case]/`) that draw ~13M organic visits a month.

**How platforms get supply.** Every large gallery mixes first-party seeds,
which set the bar, with community templates, which add breadth. Miroverse
gets weekly volume from exposure alone: features, creator profiles, "top
picks" and a Monday release. Notion and Canva pay, through sales fees or a
royalty pool, and Figma has paused new paid sellers. Airtable Universe died
once it stopped covering the product. Canva's Magic Design and Microsoft
Create use AI to vary human-made templates, not to replace them.

**Licensing.** Canva, Slidesgo, SlidesCarnival, Microsoft, Google and
Notion templates are all non-redistributable, and a public gallery is
redistribution. The catalog README already forbids them. The safe path:
- Read competitor galleries **for use-case gaps only**.
- Author content, structure and copy ourselves.
- Pull in only open **parts**: Lucide (ISC) and Tabler (MIT) icons, OFL
  fonts (Pretendard, Noto Sans KR), and a few Pexels or CC0 photos, each
  with its provenance recorded.
- Never run a competitor file through our PPTX/DOCX/XLSX importers.

**Our bottlenecks** (catalog audit):
1. Every seed is hand-written TypeScript. The author/reviewer loop exists
   only on paper.
2. sheet, doc and board have no offline thumbnail renderer, so they still
   need a browser. The 2026-12-20 recovery published 16 of them by hand.
   (Resolved by B2.)
3. Sheet cached totals are checked per slug by hand.
4. There is no `locale` field.
5. Browsing does not scale: single-select filters, substring search, no
   shareable URLs, no collections.
6. There is no template SEO. `/t/:id` returns 404 to crawlers on GitHub
   Pages.

## Strategy

1. **Win where Canva is thin:** sheets, forms, and agile/strategy boards
   are our native types, and Canva's shelves for them are small or missing.
2. **Cover use cases, not looks.** Use Canva's category lists as the gap
   list and author every template originally.
3. **Korean-native, not translated.** MiriCanvas (20M sign-ups, 530k+
   templates) shows the demand. 결재란, 품의서, 견적서 and 주간업무보고
   are conventions no translated English template carries.
4. **Seeds first, community second, money last.** Exposure-based
   incentives work, and we have no payment plumbing.
5. **Make breadth findable.** A catalog that search engines cannot see
   and users cannot filter wastes the authoring.

## Track A — Seed waves (first-party)

### Wave 1: ~55 seeds, no new product capability needed

- [x] **Sheet (14):** expense report, inventory/stock tracker, attendance,
      employee timesheet, OKR tracker, habit tracker, CRM/lead pipeline,
      project timeline (Gantt-style bars via conditional fill), purchase
      order, P&L/income statement, decision matrix, event budget, savings
      goal, grade book
- [x] **Form (8):** RSVP, job application, course/training feedback, NPS
      survey, workshop sign-up, bug report, leave request, volunteer
      sign-up
- [x] **Board (12):** flowchart, mind map, SWOT, customer journey map,
      business model canvas, Eisenhower matrix, kanban, org chart, RACI,
      stakeholder map, timeline, moodboard (fills `design/moodboard`)
- [ ] **Doc (11):** resume, cover letter (fills
      `people/resume-cover-letter`), business proposal, one-pager,
      meeting agenda, incident postmortem, creative brief, employee
      handbook outline, lesson plan, class syllabus (fills
      `education/classroom-admin`), press release
- [ ] **Note (5):** daily planner, weekly journal (fills
      `personal/planner-journal`), reading notes, standup log, decision
      log
- [ ] **Slides (5):** startup pitch deck, company profile, sales deck,
      onboarding/training deck, thesis defense

Exit: no empty taxonomy leaves; at least 12 seeds of each kind except
note; work at no more than 40% of seeds.

### Wave 2: ~25 Korean-native seeds (needs B4)

- [ ] 품의서/기안서 with a 결재란, 견적서, 거래명세서, 주간/월간 업무보고,
      회의록, 근태·연차 관리표, 경비 정산서, 국문 이력서/자기소개서,
      사업계획서 deck, 학급 운영 계획, 동아리/행사 참가 신청 form, …
- [ ] Hangul fit pass: Pretendard or Noto Sans KR, and lint text fit per
      locale (Korean text wraps differently)

### Wave 3: variants of what gets used (needs B1)

- [ ] Rank seeds by `useCount`; draft industry, locale and season
      variants of the top 10 with the author agent; run the same review
      bar
- [ ] Seasonal collections (new-year planning, back-to-school, year-end
      review) assembled from existing seeds plus 2–4 new ones each

## Track B — Pipeline enablers (in priority order)

- [x] **B1 Author skill + reviewer loop.** Build the 8-step loop from the
      scaling doc: grid cell → brief → seed → gates → render → vision
      reviewer → batch PR of ≤12 with contact sheets → human merge →
      `sync:templates`. Use obvious placeholders (`<team>`, `$0`), never
      real-looking figures, and require meaningful human edits.
- [x] **B2 Offline thumbnail renderers for sheet/doc/board** (scaling
      Phase 2). This removes the browser step entirely: every kind goes
      through `sync:templates` and `register:templates` is deleted.
- [x] **B3 Node formula evaluation for sheet seeds.** Replace the per-slug
      hand-derived totals in `catalog.spec.ts`.
- [x] **B4 `locale` + `familyKey` on `TemplateSeed` and listings**, a
      gallery locale filter, and ko slugs.
- [x] **B5 Near-duplicate gate and derived order pin**, so adding a seed
      is one file plus one import.
- [x] **B6 Taxonomy v3.** Add leaves the waves need, such as
      `work/diagram-framework`, `education/quiz-assessment`,
      `people/hr-forms` and `personal/health-habits`, with a migration.
      Shipped additively, no migration: `work/diagram-framework`,
      `people/{hiring,time-attendance,performance}`, new tops `sales` and
      `operations` (scaling doc §1 "Taxonomy v3"). Leaves for the doc,
      note and ko waves are added when those seeds land.
- [x] **B7 Provenance.** Add a per-seed asset list (URL + license), plus a
      gate that fails on any asset without one, and fill in the README's
      Attribution section.

Track B shipped in [20261221-template-track-b](20261221-template-track-b-todo.md);
open follow-ups (ko→en browse fallback, publish-form locale picker, font
license gate) are listed there.

## Track C — Community supply (exposure-first)

- [ ] **C1 Public submission guidelines.** Publish the reviewer rubric
      (originality, instructions, no near-duplicates or colour variants,
      licensed assets) with fixed rejection codes shown to the submitter.
- [ ] **C2 Creator profiles** at `/u/:username/templates` (already
      planned in scaling §5), with use counts and a "Featured" badge.
- [ ] **C3 Weekly "New this week"** release from batched approvals, plus
      the collections from Wave 3.
- [ ] **C4 Anti-spam:** per-creator submission cap, near-duplicate
      refusal, no off-platform links in descriptions.
- [ ] **C5 Policy call:** whether to accept AI-assisted submissions, and
      how to label them.
- Deferred: paid templates and royalties. Revisit when community volume
  outgrows review capacity.

## Track D — Discovery

- [ ] **D1 Shareable filter state** (URL query) and multi-select type and
      category filters
- [ ] **D2 Prerendered SEO pages** for `/templates/:type/:usecase` and
      `/t/:id` (title, description, count, related links). These are
      Canva's main organic channel. Fix the GitHub Pages 404 for crawlers.
- [ ] **D3 Search:** trigram or tag-aware matching instead of substring
- [ ] **D4 Collections surface** (featured, seasonal, new this week)

## Not chasing (product gaps, not catalog gaps)

Social and print formats, video and animation, a stock-photo library,
print sizing. Charts inside docs and slides, and calendar/timeline
primitives, would unlock more template categories; they are product
roadmap items, listed here only as dependencies.

## Sequencing

| Step | Work | Unblocks |
| --- | --- | --- |
| 1 | Wave 1 sheet + form + board by hand (~34), D1 | Fast wins where Canva is thin |
| 2 | B2, B3, B5, B7 | Every kind headless; cheaper seeds |
| 3 | B1 author/reviewer loop | Throughput: tens of seeds a week |
| 4 | Rest of Wave 1, B4 + Wave 2 (ko) | Korean market |
| 5 | C1–C4, D2–D4 | Community breadth + organic traffic |
| 6 | Wave 3 variants + seasonal collections | Compounding on what gets used |

## Metrics

- Public listings per kind, and empty leaves (target 0)
- Share of seeds outside `work` (target ≥ 60%)
- Gallery view → "Use template" conversion (`viewCount`, reviewer
  Performance view on `/admin/templates`); `useCount` distribution
- Review throughput (templates per week) and rejection-code mix
- Organic sessions landing on `/templates/*` and `/t/*` (after D2)
