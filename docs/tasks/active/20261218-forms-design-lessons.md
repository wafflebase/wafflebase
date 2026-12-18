# Forms Design — Lessons

## Findings

- Server cell writes address cells by A1 index and grow the axis on demand,
  so two writers computing "first empty row" from stale snapshots can land
  on the same existing row id and silently overwrite each other. Appends
  must create fresh row ids, never resolve an index.
- Sort rewrites cells but only deletes cells the sorting client knows
  about, so rows appended concurrently under fresh ids survive it.
- Any share-link token attaches the Yorkie document read-only. A public
  form must not reuse share links: respondents get a REST-only published
  snapshot.
- Yorkie's per-cell cost is dominated by TimeTicket metadata (24 B each in
  size accounting), not cell text; capacity is bounded by cell count.
- When the user is unsure between builder paradigms, a decision page with
  three rendered first-viewport sketches settles it faster than prose
  pros/cons; they picked the outline · editor · preview structure on sight.
- Parallel agents with disjoint file ownership worked, but cross-agent
  contracts drift at the seams: a service method without its controller
  route, a client page size above the server cap. Exercise every seam end to
  end before trusting per-package green tests.
- A hand-signed test JWT must carry the same claims as a real session
  (`email`): editors gate on `/auth/me` fields and otherwise spin on
  "Loading…" with no error.
- Self-review round 1: docs (README limits stale), correctness (individual view assumed Timestamp at column 0), design-fit (a deleted response column was never recreated, so answers vanished) — all fixed; test-adequacy, blast-radius and security lenses failed on infra and rerun in round 2.
- UI check (impeccable harden + clarify, keyboard + 393px): option labels collapsed to 19px beside the Go-to select (blocking), theme panel unreachable under 1280px, respondent chrome ignored the browser language, faint focus ring, invalid listbox structure, delete-undo reverted the wrong edit, silent bad validation rules, dead-end unlinked responses tab — all fixed by the owning agents.
- Self-review round 2: security (server ran author regex on respondent text = ReDoS → server skips patterns, 200-char cap; headerImage accepted any URL), correctness (republish mid-session stranded respondents; materializer starvation and backoff-after-take), blast-radius (share-card Record missing form; trashed docs still written), test-adequacy (no controller specs, no real-Yorkie or Postgres-lock tests) — fixing all; disputing route-level @Throttle (global ThrottlerGuard already covers it).
- Self-review round 3 (bound reached): correctness (self-targeting section never offered Submit; answers formatted against the current publication lost deleted option labels; answers to deleted questions dropped; autofill could trip the honeypot) and design-fit (duplicate image URL helper) — all fixed by freezing each answer's display at submit and binding orphan columns; backoff-after-take was stale (fixed in round 2, sheetsWithPending uses notIn). Throttle rebuttal was not re-raised. blast-radius, test-adequacy and security failed on infra in round 3, so their last verified run is round 2.
- Critique (25/40, 26 findings) fixed by four parallel agents: send/publish/close flow (labeled Send, state-aware Publish, live accepting via PUT .../accepting), zoned Timestamp, response notifications, per-question branching toggle, Change sheet… guard, respondent dark mode and confirmation, progress, KR serif. F25 (shared save chip) deferred — it is a shared SiteHeader component.
- Re-critique 28/40 (22 findings) fixed by four parallel agents: stale 'Publish changes' after a live close (published cache patched), branch fall-through shown and linted with one-click Submit, notify/time zone live via PUT .../live-settings, Closed chip + Reopen, phone Send, header status chip, Discard changes, honest summary bars, open-row deep link (rowIds + anchorColId), capacity meter, empty-state CTAs, 5xx copy, page history across reload, searchable time zone.
- Round-3 critique (28/40, no P0/P1, 22 findings) fixed by three agents: backward/self branch lint, rail warnings, Settings regrouped into Responses (Applies now) and Respondents (On publish), Continue-to-section, Send closed state and share, in-app preview, discard undo, draft diff tooltip, shortcut sheet, tab in URL, plain answer list, pager jump, anonymity line. Found and fixed a Radix bug: a dialog opened from a menu item left body pointer-events:none.
- Round-4 critique (29/40, 17 findings) fixed by three agents: live status chip kept with draft changes, publish button shows the change count, publish confirms branch warnings, 1024-1279 keeps a labeled outline and folds the preview instead, warnings summarized with loops merged and fix buttons for backward targets, neutral group captions, radio-group theme choices, path-based progress without a denominator, preview follows selection, success-token status dots, ko term unified to 설문지 링크.
- Seed templates: four form templates (IT equipment request, event registration, employee pulse survey, customer feedback) with a canvas form thumbnail renderer so they reach the gallery through sync:templates; the builder now registers a thumbnail source and auto-captures. Approving them into the public gallery locally needs the Yorkie event webhook registered on the project.
- Typography: benchmarked form products (Google Forms/Roboto, Tally+Jotform/Inter, Typeform/Source Sans) and Korean norms (Pretendard); bundled OFL faces served from the app origin (no CDN): Modern=Pretendard, Editorial=Newsreader+Gowun Batang titles over Pretendard, Friendly=Nunito+Gowun Dodum; respondent scale 26/32 title, 20/22 section, 17/18 question, 16 body; keep-all follows the form's content; builder headings mapped to DESIGN roles. The type detector reads DESIGN.md frontmatter tokens, not prose, so new faces and sizes must be registered there.
