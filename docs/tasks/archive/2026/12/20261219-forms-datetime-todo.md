# Forms: date-and-time question

**Created**: 2026-12-19

A form author restricts when respondents may pick a date and a time. The
author paints the allowed range on a calendar (comp B1); the respondent picks
an allowed day on a month calendar, then a time slot (comp A1). Comps:
https://claude.ai/artifact/G212cGffCpDiESTiFZKqH3. Benchmarks: Zoho Forms
and Fillout cover date-time ranges; scheduling products (Calendly, Cal.com,
Naver Booking) set the calendar-plus-slots pattern.

## Contract (core, `@wafflebase/core/forms`)

- New question type `datetime`; answer `YYYY-MM-DD HH:MM` in the form's time
  zone (`settings.timeZone`, else UTC). The sheet cell shows it as submitted.
- `FormQuestion.dateTime: FormDateTimeRange`:
  `start?` (`YYYY-MM-DD` or `today`), `end?` (`YYYY-MM-DD`; absent = open),
  `weekdays?` (0–6; absent = every day), `from`/`to` (`HH:MM`, `to` may be
  `24:00`, exclusive), `step` (15 | 30 | 60). Slots start at `from` and step
  while `< to`.
- `start: 'today'` also hides today's slots that have already passed.
- Shared helpers in `datetime.ts`: today/now in a zone, allowed date, slots
  for a date, answer check. The respondent page and the server use the same
  ones; the server re-checks on submit (`out-of-range`).

## Work

- [x] Core: type, range, helpers, validation, factory defaults, tests.
- [x] Backend: sanitize `dateTime` on publish/PUT definition; submit passes
      `now`; MCP/CLI type lists; specs.
- [x] Respondent (A1): calendar + slot buttons grouped 오전/오후, time zone
      label, keyboard, 393px layout; renderer tests.
- [x] Builder (B1): type in the picker and outline; range calendar (click
      start, click end), "응답하는 날부터", "종료일 없음", weekday toggles,
      from/to/step; preview; tests.
- [x] i18n en/ko for every new string.
- [x] Docs: forms design doc, user docs, REST doc.
- [x] verify:fast, browser e2e (build → publish → answer → sheet), PR. (#1319)

## Review

- Contract first (core), then three agents in parallel on disjoint files:
  backend + docs, respondent picker, builder editor. Integrated suites:
  frontend forms 369, backend form/mcp 217, core forms 28.
- Browser e2e on a local stack: Date and time question → range Dec 21 –
  Jan 15, weekdays, 09:00–18:00 by 30 → preview mirrors it → publish →
  respondent calendar greys weekends and out-of-range days, slots grouped
  Morning/Afternoon, zone named → submit 2026-12-23 14:30 → sheet cell
  `2026-12-23 14:30`. Direct API posts for Saturday, 18:00, 14:15 and
  after the end each answer 422 `out-of-range`.
- Fixed during e2e: the time row wrapped in the narrow inspector (from/to
  now share one row, step below). Added a warning when the end date has
  passed.
- Not checked in the browser: phone width (Chrome would not shrink the
  viewport); the picker is single-column below the `@xl` frame width.
