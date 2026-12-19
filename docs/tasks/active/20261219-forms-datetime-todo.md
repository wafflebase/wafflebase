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

- [ ] Core: type, range, helpers, validation, factory defaults, tests.
- [ ] Backend: sanitize `dateTime` on publish/PUT definition; submit passes
      `now`; MCP/CLI type lists; specs.
- [ ] Respondent (A1): calendar + slot buttons grouped 오전/오후, time zone
      label, keyboard, 393px layout; renderer tests.
- [ ] Builder (B1): type in the picker and outline; range calendar (click
      start, click end), "응답하는 날부터", "종료일 없음", weekday toggles,
      from/to/step; preview; tests.
- [ ] i18n en/ko for every new string.
- [ ] Docs: forms design doc, user docs, REST doc.
- [ ] verify:fast, browser e2e (build → publish → answer → sheet), PR.

## Review

(filled in at the end)
