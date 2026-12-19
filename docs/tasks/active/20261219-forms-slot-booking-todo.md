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

- [ ] Core contract + tests.
- [ ] Backend: booking table + migration, atomic decision on submit,
      slots endpoint, sanitizer (capacity/waitlist), sheet display, MCP,
      docs, specs.
- [ ] Respondent: fetch counts for the visible month, label slots (seats
      left / waitlist n / full), 409 handling with refresh, confirmation
      shows a waitlist position.
- [ ] Builder: capacity input and waitlist toggle in the range editor,
      summary.
- [ ] Browser e2e, self-review, PR.

## Out of scope (follow-up)

- Cancelling a booking and promoting the waitlist: needs a respondent
  cancel link and a way to notify (members: in-app; others: email).

## Review

(filled in at the end)
