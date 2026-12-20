# Forms docs screenshots

The Forms user guide (#1333) shipped nine pages with no images, while every
other editor's guide has an orientation shot, tutorial checkpoint, and shots
of non-obvious dialogs (`packages/documentation/STYLE.md`, Screenshots).

## Tasks

- [x] Seed fixture forms via the REST API (workshop sign-up from the
  tutorial, with responses) in the local workspace
- [x] A. `index.md`: builder overview (desktop) + phone outline
- [x] B. `sections-and-branching.md`: branch on an answer;
  `date-and-time.md`: slot settings
- [x] C. `themes.md`: theme panel; `collect-responses.md`: Send form
  popover + respondent page
- [x] D. `review-responses.md`: Summary tab;
  `run-a-sign-up-form.md`: final checkpoint
- [x] Images under 300 KB, named `<page>-<what>[-mobile].png`, alt text
  under 125 chars
- [x] Docs build, verify:fast, self-review, PR

## Review

- 10 PNGs under `public/images/forms/` (37–140 KB): overview + phone
  builder, branching, date/time slots, theme panel, Send popover,
  respondent page, Responses summary + individual, tutorial final check.
- Captured in parallel by four agents against a demo account (Acme Team,
  hackerwins@example.com) seeded through the REST API, so no real account
  appears. Shots taken while two agents had the same form open showed a
  duplicate avatar and a presence dot; those two were retaken alone.
- Text fixes found while shooting: the phone ⋮ menu also holds Version
  history, Chat, and Publish again / Discard changes; outline branch badges
  read "→ 3" or "Submit", with the full target in the tooltip.
- Left as is: date-and-time.md names From/To/Interval, which are only the
  controls' accessible names (steps still work).
