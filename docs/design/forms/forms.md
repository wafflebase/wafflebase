---
title: forms
target-version: TBD
---

# Forms

## Summary

A Google-Forms-like survey builder. An author builds a form, publishes it,
and respondents (often anonymous, often on a phone) submit answers. Each
submission becomes **a row of real cells in a linked sheet tab**, so the
team analyzes responses with the formulas, pivots, charts, filters and
comments they already use, and can add their own columns (status, owner,
notes) next to the answers.

Responses live in Yorkie, not in a separate response store. The limits
that come with that (document size, server write cost) are addressed in
two places: Wafflebase-side write discipline (this doc) and Yorkie-side
performance work, tracked in the second-brain design "큰 문서를 위한
Yorkie 개선" (yorkie-team/second-brain#127).

### Who it is for

Ranked by how much self-hosting helps:

| Job | Why Wafflebase |
|---|---|
| Internal intake (IT/purchase requests, incident reports, leave) | Members-only responses, no public spam surface; the response tab doubles as a triage table |
| Employee surveys and HR forms with personal data | No third-party processor; data residency under PIPA/GDPR |
| Hiring applications | Personal data plus retention policy on the team's own storage |
| Education and public-sector forms | Air-gapped or residency-mandated orgs where Google Forms is unavailable |
| Event sign-up, customer feedback | Lower privacy value; the value is the sheet/chat/agent pipeline |

### Goals

- An author can build, publish and close a form without leaving Wafflebase,
  following Google Forms' builder and respondent conventions
  ("familiar before novel").
- Every accepted submission lands as exactly one row in the linked
  response tab: never lost, never duplicated, never overwriting another
  row, even while people sort, insert or delete rows in that tab.
- A burst of submissions costs one Yorkie write per batch window per
  document, not one per submission.
- Renaming, reordering or retyping a question never misaligns columns.
- Agents have parity: create a form, publish it, submit, and read
  responses through CLI / REST / MCP.

### Non-Goals

- Payments, quotas/panels/randomization (research surveys), one-question-
  at-a-time conversational mode, in-app product surveys.
- Custom CSS or arbitrary HTML in themes: on a self-hosted origin it is a
  script-injection surface, and presets cover the need.
- Email notifications (email is a non-goal of `notifications.md`); in-app
  notifications and chat cover it.
- Raising the Yorkie document ceiling inside this project (see the
  second-brain doc).

## Proposal Details

### Product shape

**Decided (2026-12-18): a `form` document type.** The comparison that led
there:

| | `form` document type | Form as a sheet tab kind ("Insert → Form") |
|---|---|---|
| Familiarity | Matches Google: New → Form, form linked to a sheet | Novel |
| Permissions | Question editors, response readers, respondents separate cleanly | Respondent access must be carved out of a sheet's share model |
| Builder | Needs its own editor anyway | Same editor, mounted inside the sheet shell |
| Cost | New type registration (~30 files outside the package, as board) | Fewer registrations, more sheet-shell surgery |

The form document owns the definition; the
response tab lives in a sheet (new or existing) the author links, the way
Google writes "Form Responses 1". The rest of this doc assumes it.

### Components

```
Builder (form-<id> Yorkie doc)      Respondent page (/r/:publicId, REST only)
        │ publish                              │ submit
        ▼                                      ▼
FormPublication (Postgres) ──────▶ POST /api/v1/forms/:publicId/responses
                                               │ validate against published version
                                               ▼
                                    FormSubmission inbox (Postgres, durable)
                                               │ worker, batched per sheet
                                               ▼
                                    Response tab in linked sheet (Yorkie cells)
                                       appendRows() — one doc.update per batch
```

### Form definition (Yorkie, `form-<id>`)

Collaboratively edited, like every other document type.

```ts
type FormRoot = {
  title: string;
  description: string;
  items: Array<FormItem>;          // ordered; reorder = move
  theme: { preset: string; headerImage?: string; accent?: string;
           fonts?: string; background?: 'plain' | 'tinted' };
  settings: {
    audience: 'members' | 'link'; // default 'members'
    oneResponsePerMember: boolean;
    confirmationMessage: string;
  };
};

type FormItem =
  | { id: string; kind: 'section'; title: string; next?: SectionTarget }
  | {
      id: string;                  // stable; never reused
      kind: 'question';
      type: 'short' | 'paragraph' | 'choice' | 'checkboxes' | 'dropdown'
          | 'scale' | 'rating' | 'date' | 'time' | 'datetime';
      title: string;
      required: boolean;
      options?: Array<{ id: string; label: string; goTo?: SectionTarget }>;
      validation?: Validation;     // number range, length, email, regex
      dateTime?: DateTimeRange;    // datetime only
    };

type DateTimeRange = {
  start?: string;      // 'YYYY-MM-DD' or 'today'; absent = no lower bound
  end?: string;        // 'YYYY-MM-DD'; absent = no upper bound
  weekdays?: number[]; // 0 (Sunday) to 6, sorted; absent = every day
  from: string;        // 'HH:MM'
  to: string;          // 'HH:MM', exclusive; may be '24:00'
  step: 15 | 30 | 60;  // minutes between slots
  capacity?: number;   // 1..1000 people per slot; absent = unlimited
  waitlist?: boolean;  // with capacity: a full slot queues instead of closing
};
```

### Date and time question

A `datetime` question asks for one slot ("날짜, 시간"), for bookings and
interview times. The answer is `'YYYY-MM-DD HH:MM'` in the form's time
zone (`settings.timeZone`, else UTC), and the sheet stores that string as
is, like `date` and `time` answers.

- **Slots.** Each allowed day offers slots from `from` every `step`
  minutes while before `to`, so 09:00–18:00 by 30 offers 09:00 … 17:30.
- **Days.** A day is allowed when it is on or after `start`, on or before
  `end`, and on one of `weekdays`. `start: 'today'` is the day the
  respondent answers, read in the form's zone, and it also hides today's
  slots that have already passed. A new question starts at `today`,
  09:00–18:00 by 30, with no end date and every weekday.
- **Respondent page.** A calendar greys out days with no slot; picking a
  day lists its slots as buttons.
- **Server re-check.** The rules live in `@wafflebase/core/forms`
  (`dateTimeSlots`, `checkDateTimeAnswer`) and both sides run them. The
  submit path re-checks the answer against the published range at
  submission time and answers `422` with `out-of-range` for a slot the page
  would not offer (`invalid-value` when it is not `YYYY-MM-DD HH:MM`).
- **Definition check.** `form-definition.ts` refuses an unreal date, a
  malformed time, `from` not before `to`, a step other than 15/30/60, and
  empty or repeated weekdays. A `datetime` question without a range gets the
  default; other types drop `dateTime`. Publish alone also refuses an `end`
  before a fixed `start` and a fixed span shorter than a week that holds
  none of the chosen weekdays (`dateTimeSpanHasWeekday`): draft reads and
  `PUT` keep such a range, since the builder passes through it and warns.

### Slot booking

A `datetime` question with a `capacity` books slots first come, first
served: each slot takes up to `capacity` people, and with `waitlist` a full
slot keeps taking answers as a queue instead of closing.

- **Seats.** A seat is a `FormSlotBooking` row `{formId, questionId, slot,
  submissionSeq, status}`, where `slot` is the answer string and `status`
  is `confirmed` or `waitlisted`. The rule is `slotAvailability` in
  `@wafflebase/core/forms`, which the respondent page also uses to label
  slots.
- **Decided under the publication row lock.** The submit transaction
  already locks the form's `FormPublication` row first (the `lastSeq`
  bump), which serializes every submission of the form. Still under it,
  each answered capacity question counts the slot's confirmed and
  waitlisted rows and books: confirmed while `booked < capacity`; else
  waitlisted at position `waiting + 1` with `waitlist`; else `409 {
  code: 'slot-full', questionId }`, rolling back the whole submission (no
  row, no seq, no respondent record). One lock per form needs no lock
  ordering, so several slotted questions cannot deadlock, and two
  respondents racing for the last seat get one confirmation and one `409`
  (`test/form-slot-booking.e2e-spec.ts`). A per-slot advisory lock would
  allow more parallelism, but every submission already queues on the row
  lock, so it would add a second lock without shortening that queue.
- **Response.** The `202` carries `bookings` (question id → `confirmed`, or
  `waitlisted` with its `position`), so the confirmation page can say
  where the respondent stands.
- **Policy at booking time.** Seats follow the capacity and waitlist of
  the version the respondent answered. Every submit re-reads the
  publication version under the row lock and answers `409 form-updated`
  if a publish landed after the form was loaded, so neither the answers
  nor a seat are decided against a superseded definition (including one
  that just gained a capacity).
- **Counts.** `GET /api/v1/public/forms/:publicId/slots?from&to` returns
  `FormSlotCounts` (question id → slot → `{ booked, waiting }`) for the
  current publication's capacity questions, slots dated `from`..`to` (at
  most 31 days; past 20,000 slot groups it answers `422` instead of a
  partial count), with the public view's access
  rules and its own per-form limit (60 reads a minute per member or IP).
  The page fetches the visible month and labels slots (seats left, waitlist
  n, full). Publish allows a capacity on at most 20 questions, and submit
  counts every requested slot in one read, so the work done under the
  form's row lock stays small.
- **Sheet.** The frozen display keeps a waitlisted answer's position apart
  from its value (`FormDisplayEntry.waitlist`), and the materializer
  appends it in the response tab's own locale, like the other
  server-written labels: "2026-12-23 14:30 (waitlist 2)", "2026-12-23
  14:30 (대기 2번)". The tab's locale lives in its Yorkie meta, which the
  submit path never attaches, so the label is rendered at apply time.
  Confirmed answers stay plain.
- **Republish.** Bookings are keyed by question id and slot, not by
  publication version, so they survive republishing. Changing `capacity`
  leaves existing bookings as they are: lowering it below the confirmed
  count demotes no one (the slot just reads as full), and raising it makes
  room for new answers only, without promoting the waitlist. Bookings are not tied to
  `FormSubmission` (the inbox purges applied rows after 30 days) and
  cascade away with the publication, i.e. when the form is deleted.
- **Out of scope.** Cancelling a booking and promoting the waitlist: both
  need a respondent cancel link and a way to tell the promoted person
  (members in-app, others by email, a non-goal here).

### Themes

The respondent page carries the author's theme; builder chrome never does
(editor chrome keeps the One Accent Rule).

- **Presets** (a curated set, e.g. Maple, Denim, Leaf, Berry, Charcoal,
  Plain), each a token set: header treatment, accent, background, font
  pairing.
- **Overrides** on top of a preset: header image (uploaded to the
  workspace's file storage), accent from a contrast-checked swatch list,
  font pairing from a short list, background plain or tinted.
- Accents are validated for contrast against the background and the
  button label before they can be chosen, so a theme cannot make the form
  unreadable.
- Stored in `FormRoot.theme` and snapshotted into the publication, so a
  theme change goes live only on publish.

### Live settings and notifications

- **Live settings.** Accepting responses, the closed message, notifications
  and the time zone take effect at once on a published form:
  `PUT .../live-settings` rewrites those fields in the stored publication
  without bumping its version, and the builder also writes the draft so the
  next publish snapshots the same values. Questions, theme and audience
  still wait for Publish.
- **Time zone** (`settings.timeZone`, IANA, seeded from the creator's
  browser) sets the zone the sheet's Timestamp column is written in; with
  none it is UTC and the header reads "Timestamp (UTC)". A form created from
  a template gets the same seeding: `POST /templates/:id/use` carries the
  browser's zone, a copy without `settings.timeZone` adopts it, and one that
  names a zone keeps it (`withFormTimeZone`, `document-copy.service.ts`). The
  CLI and `/api/v1` use paths send no zone yet: a copy whose source names
  one (say Europe/Paris) keeps it, since the copy carries `settings`
  unchanged, and only a copy of a source without one stays UTC. The labels
  the server writes (sheet suffix, tab name, Timestamp, "Untitled question")
  follow the linking member's locale (Korean: "(응답)", "설문 응답",
  "타임스탬프"), recorded on the tab so later rewrites keep its language.
- **Notify me** (`settings.notify`) sends the form's author one in-app
  notification per form, folding a burst of responses into a single unread
  row ("3 new form responses") that opens the Responses tab.
- **Branching** is a per-question toggle ("Go to section based on answer",
  `branching`); off keeps option targets but ignores them.

### Publishing

Respondents never attach a Yorkie document: any share-link token today
attaches read-only (`yorkie-auth.controller.ts:427`), which would expose
the form document and anything linked to it.

- **Publish** snapshots the definition into `FormPublication`
  `{formId, version, definition JSON, publicId, audience, accepting,
  closedMessage}`. Re-publishing bumps `version`; the respondent page and
  the submit endpoint always use the published version, so a half-edited
  draft is never visible.
- **Respondent page** `/r/:publicId` renders from `GET
  /api/v1/forms/:publicId` (no Yorkie, no workspace chrome), phone-first.
- **Audience `members`** requires sign-in and workspace membership;
  `link` accepts anonymous submissions. `link` is opt-in per form, and an
  admin setting can disable it workspace-wide.

### Storage split

The form definition is the Yorkie root of `form-<id>`. Everything the
server owns lives in Postgres: `FormPublication` (the published snapshot,
stable `publicId`, `version`), `FormLink` (form → sheet document and tab),
`FormSubmission` (the inbox) and `FormSlotBooking` (seats on capacity
slots). Publishing reads the definition from
Yorkie on the server; clients never send it.

### REST surface

Authenticated (session or API key), `/api/v1/workspaces/:wid/forms/:documentId`:
`GET` status, `POST /publish`, `POST /link` (`{ sheetId? }`, creating a new
"<title> (Responses)" sheet when absent), `GET /responses`. Public,
optional session, `/api/v1/public/forms/:publicId`: `GET` the form view,
`GET /slots?from&to` (slot booking counts), `POST /responses` (`202`,
`422 { errors }`, `409` closed, already responded or slot full). Shapes are the `FormStatus`, `PublicFormView`,
`FormSubmitRequest` and `FormResponsesPage` types in `@wafflebase/core/forms`.

### Submission path

1. `POST /api/v1/forms/:publicId/responses` validates the answers against
   the published version (required, types, validation rules, option ids,
   date and time ranges),
   enforces audience and one-response-per-member, then inserts a
   `FormSubmission {formId, seq, version, answers JSONB, respondentId?,
   submittedAt, appliedAt?}`. `seq` is allocated per form inside the insert
   transaction (chat's pattern). Returns `202`.
2. A worker on the existing Postgres outbox pattern
   (`webhook-delivery.worker.ts`, `FOR UPDATE SKIP LOCKED`) picks pending
   submissions **per linked sheet**, every few seconds or when N are
   pending, and applies them in one `doc.update`.
3. The response tab's meta records `lastAppliedSeq`. The worker reads it
   on attach and skips anything at or below it, so a crash between the
   Yorkie write and marking `appliedAt` never duplicates rows.

The inbox is a durable queue, not the response store; the sheet is.
Applied submissions stay in the inbox for 30 days (recovery, re-link),
then the worker deletes them.

### `appendRows` — the sheets primitive

There is no append today: server writes address cells by A1 index, and
the grid grows by pushing new axis ids until the index exists
(`worksheet-grid.ts:25-58`). Writing at a "first empty row" computed from
a stale snapshot can resolve to an **existing** row id and silently
overwrite another submission.

`appendRows(tabId, rows)` instead:

- creates a fresh row id per submission and inserts it **after the last
  row that holds data** (CRDT array insert-after), so two concurrent
  appends after the same row both survive;
- writes cells keyed `rowId|colId` using the tab's question→column map;
- never reads or writes by numeric index.

Why it survives a concurrent sort: `sortFilterByColumn` reads the range,
deletes the cells it knows about (`yorkie-store.ts:363`) and rewrites
them (`sheet.ts:4225-4247`). Cells under a row id the sorter has not seen
are not in its delete set. The concurrency suite must prove this (append
vs sort, insert, delete rows, delete tab).

### Response tab

An ordinary sheet tab with meta `{ kind: 'form', formId,
columns: { [questionId]: colId }, lastAppliedSeq }`.

- Row 1 is the header; column A is `Timestamp`, then email when
  collected, then one column per question in form order at link time.
- Columns are bound by **axis id**, not header text or position. Renaming
  a question rewrites the header cell; users may rename, move or insert
  columns freely without breaking ingestion.
- A new question appends a column at the right. A deleted question keeps
  its column (header marked archived). A retyped question keeps its
  column. This avoids Google's orphaned-column behavior.
- Users may sort, filter, format, comment and add their own columns. If
  the bound column was deleted, the worker recreates it at the right and
  shows a warning in the builder.

### Builder UX

Chosen in a three-way structure round (outline · editor · preview, over
edit-on-the-page and a Google-style card stack): structure on the left,
the selected item in the middle, and what the respondent will see always on
the right. It wins for the forms this product is for (intake and HR forms
with sections and branching), where seeing the whole structure matters
more than typing speed.

**Shell.** The standard editor header (back, form icon, editable title,
save state, collaborator avatars, Preview, **Add editors** for collaborator
sharing, and a state-aware publish control: **Publish** → **✓ Published**
→ **Publish changes**). Once published, a labeled **Send** popover carries
the respond link, the audience and the response sheet; it opens by itself
after the first publish, which also links a new response sheet when none
is linked. Only one primary button shows at a time, then tabs Questions · Responses *n* ·
Settings. Editor chrome stays zinc with syrup as the one accent; the form's
theme appears only inside the preview.

**Outline (left, 280px).** Numbered sections with 32px question rows (type
glyph + title). The selected row takes the butter selected wash. Choice
options that branch show a muted `→ 3` badge; a branch to a deleted section
shows a warning badge instead. Rows drag to reorder within and across
sections. Peers' selections show as small avatar dots on the row they
are editing. `+ Question` / `+ Section` sit at the bottom. The outline
collapses to an icon rail for short forms, so a five-question form does not
feel heavy.

**Inspector (center).** Edits the selected item with standard controls:
title, type select, description toggle, options table (drag handle,
option text, "go to section" select, remove), required switch, response
validation, shuffle options. Selecting a section shows its title,
description and "after this section" target.

**Preview (right, 420px).** A phone frame (desktop toggle) rendering the
published respondent page with the current theme. It scrolls to and marks
the selected question, so the author always sees the change in place. A
**Theme** button in the preview header swaps the inspector for the theme
panel (presets, header image, accent, fonts, background) while the
preview stays visible. The preview is clickable: choosing an option follows
its branch, so authors test logic without publishing.

**Keyboard.** Up/Down moves through the outline; Enter on a question adds
the next question of the same type after it; `/` in an empty title opens
the type menu; Mod+D duplicates; Delete removes with undo.

**Phone (< 640px).** The outline is the screen; tapping a row opens the
inspector as a full-screen sheet with a back button; Preview is a header
action. No three-pane layout below the panel dock width (768px): between
640 and 768px the preview becomes a header toggle.

**States.** Empty form: the outline shows one untitled question and the
inspector focuses its title. Unpublished changes: a "Draft changes"
marker beside Publish. Linked sheet missing or over budget: a banner over
the inspector with the fix ("Link a sheet", "Link a new sheet").

### Respondent page

Phone-first, rendered from the publication with the author's theme.

- One section per page with a progress bar and Back / Next; Submit on the
  last section. Validation errors show inline under the question on Next.
- Answers persist in session storage until submit, so a reload or a lost
  connection keeps them; a failed submit offers retry without losing input.
- States: closed (the author's closed message), already responded (one
  response per member), sign-in required (`members` audience), submitted
  (confirmation message, "Submit another response" when allowed).
- Footer: the workspace name and a small "Made with Wafflebase".
- Inputs render at 16px on phones (no iOS zoom), 44px touch targets.

### Responses tab

- **Summary:** per question, a chart from the chart tokens (bars for
  choices, distribution for scales, latest answers list for text) with
  counts.
- **Individual:** one response at a time with a pager and a link to its
  row in the sheet.
- **Link status strip:** the linked sheet and tab ("Open in sheet"),
  pending versus applied count while the worker catches up, and a capacity
  meter against the sheet budget.
- Both views read the response tab; there is no second copy of the data.

### Capacity

The response tab shares the sheet's Yorkie budget. From measured
constants (`csv-importer.ts:94-122`: ~110 B per cell, 2 B per character,
+106–160 B when styled) against an 8 MB working budget:

| Form | Bytes per response | Responses per sheet |
|---|---|---|
| 3 questions, 10 chars | ~0.6 KB | ~12,000 |
| 10 questions, 10 chars | ~1.6 KB | ~5,000 |
| 10 questions, 30 chars | ~2.0 KB | ~4,000 |
| 5 questions, 200 chars | ~2.8 KB | ~2,900 |
| 20 questions, 30 chars | ~3.7 KB | ~2,200 |

These are estimates; Phase 0 measures them. Behavior near the limit:
warn the author at 80% of budget; at 100%, keep accepting into the inbox
and stop applying, with a builder banner to link a fresh sheet.
The author links a fresh sheet; there is no auto-rollover. The ceiling
itself moves with the Yorkie work.

### Abuse controls (`link` audience)

- Per-form rate limit on the submit route, separate from the global
  120/min/IP bucket; correct client IPs require `BACKEND_TRUST_PROXY`.
- Honeypot field plus self-hostable proof-of-work. No reCAPTCHA or
  Turnstile, since they need a vendor cloud and break air-gapped installs.
- Payload caps (answer length, total size), and a workspace admin kill
  switch for `link` forms.
- Reports flow into the existing `report-and-block` moderator queue.

### Agents and integrations

- REST / CLI / MCP: create and edit forms, publish/close, submit, read
  responses (a response read is a range read on the response tab).
- Webhook `form.response_submitted` (thin event, re-fetch), emitted when
  the submission is accepted.
- v2: post each submission to a chat channel, optionally one thread per
  response.

### Scope

**MVP:** question types above; required; sections with go-to-section
branching; validation; publish/close; members/link audience; one response
per member; linked response tab via `appendRows`; Summary/Individual
views; theme presets with header image, accent, fonts; pre-filled links;
embed iframe; CSV/xlsx export through the sheet;
CLI/REST/MCP; abuse controls.

**v2:** per-question show/hide logic with AND/OR; hidden fields from URL
parameters; calculations and quiz scoring; response editing; grid
questions; chat notifications; anonymous file upload (MinIO, size/type
caps); AI drafting and response summaries.

**File upload question — assessed, not built.** It is not a question type
but a new public write surface: an unauthenticated upload route keyed by
`publicId` with staged uploads that a submit claims, attachment rows tied to the response, a link column in the
response sheet, per-question type and size limits (~10 MB), a per-form
storage quota and upload rate limits, serving that only ever downloads
(`Content-Disposition: attachment`, `nosniff`) so an upload cannot run as
our origin, and optionally a malware scan. Until that is worth building, a
form asks for a URL to a file the respondent hosts (a text question with
`url` validation).

### Registration footprint

`Document.type` is a plain string (no migration). Board (#606) is the
precedent, about 30 files outside its package. Key places:
`document.dto.ts` `DOCUMENT_TYPES`, `yorkie-doc-key.ts` prefix and
`YORKIE_ATTACHED`, `documents.controller.ts` create path (unknown types
fall back to `sheet`), `document-copy.service.ts`, webhook route letters,
MCP tools, template seeds, core `DOCUMENT_ROUTES` (letters `s d p n b f`
are taken; the builder takes `q`, the respondent page `/r/:publicId`),
frontend `TYPE_META`,
`create-items.ts`, `shared-document.tsx`, i18n labels (en + ko), thumbnails,
and the CLI type union (which also still lacks `board`).

### Phases

0. **Measure.** Per-cell byte breakdown, snapshot size / attach time /
   browser memory at 1k, 5k and 10k responses, server write time by batch
   size. Feeds this doc's capacity table and the Yorkie doc.
1. **`appendRows` + concurrency suite** (append vs sort/insert/delete,
   two writers).
2. **Form type + builder** (definition, collaborative editing, preview).
3. **Publish + respondent page + submit + worker + response tab.**
4. **Summary/Individual views, agent surface, webhook, abuse controls.**

### Risks and Mitigation

| Risk | Mitigation |
|---|---|
| Response tab hits the Yorkie size ceiling | Budget warnings, inbox keeps accepting, link a fresh sheet; ceiling raised by Yorkie work |
| Server write attaches the whole snapshot | Batch per sheet per window; pooled long-lived server client; Yorkie-side server update API |
| Lost or duplicated rows | `appendRows` by fresh row id; `lastAppliedSeq` in tab meta for idempotency |
| Spam on a self-hosted public endpoint | Members-only default, per-form limits, honeypot + proof-of-work, admin kill switch |
| Respondent sees more than the form | Respondents use REST against the published snapshot only, never Yorkie |
| Revision snapshots grow with ingestion | Batching cuts change count; tracked in the Yorkie doc |

### Alternatives considered

| Alternative | Why not |
|---|---|
| Postgres as the canonical response store, sheet as a read-only view (datasource-style tab) | Loses real cells: formulas need a new resolver and users cannot add status columns. Chosen direction is Yorkie plus upstream performance work |
| Write each submission with the existing cells `PATCH` | One full attach per submission; index-based writes can overwrite rows |
| Grist/Airtable "form view over any table" | Needs typed columns a free-form sheet lacks; reconsider once `data-validation` rules can define a schema |
