# Forms: first-come slot booking

**Created**: 2026-12-19

A `datetime` question can cap how many people take each slot, show how
many seats are left, and queue latecomers on a waitlist. Builds on the
date-and-time question (#1319).

## Contract (core)

- `FormDateTimeRange.capacity?` (1–`MAX_SLOT_CAPACITY`) and `waitlist?`.
- `slotAvailability(range, count)` → `unlimited` | `open` (remaining) |
  `waitlist` (waiting) | `full`; the page labels slots with it and the
  server decides with the same rule under a lock.
- `GET /api/v1/public/forms/:publicId/slots?from&to` → `FormSlotCounts`
  (question id → slot answer → `{ booked, waiting }`), same audience
  rules as the public view.
- Submit returns `bookings` (confirmed, or waitlisted with a position); a
  full slot without a waitlist answers `409 { code: 'slot-full',
  questionId }`.
- Sheet: a waitlisted answer shows its queue position after the slot.

## Work

- [x] Core contract + tests.
- [x] Backend: booking table + migration, atomic decision on submit,
      slots endpoint, sanitizer (capacity/waitlist), sheet display, MCP,
      docs, specs.
- [x] Respondent: fetch counts for the visible month, label slots (seats
      left / waitlist n / full), 409 handling with refresh, confirmation
      shows a waitlist position.
- [x] Builder: capacity input and waitlist toggle in the range editor,
      summary.
- [x] Browser e2e, self-review, PR. (#1320)

## Out of scope (follow-up)

- Cancelling a booking and promoting the waitlist: needs a respondent
  cancel link and a way to notify (members: in-app; others: email).

## Review

- Contract commit, then three agents on disjoint files (backend+docs,
  respondent, builder). Suites: frontend 402, backend 239, core 30+, DB
  e2e races for the last seat and waitlist positions.
- Browser e2e: capacity 1 + waitlist → slots read "1 left" → first answer
  "Your booking is confirmed" → the slot turns to the waitlist → second
  answer "You're #1 on the waitlist" → sheet rows `2026-12-21 10:00` and
  `2026-12-21 10:00 (waitlist 1)`.
- Fixed from e2e: an empty queue read "Waitlist · 0"; it now reads "Join
  waitlist" / "대기 신청".
- The backend counts seats under the publication row lock the submit
  path already takes (one lock per form), not a per-slot advisory lock.
