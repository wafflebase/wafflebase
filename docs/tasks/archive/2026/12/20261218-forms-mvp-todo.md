# TODO — Forms MVP (one PR)

Design doc: [forms.md](../../../../design/forms/forms.md) · Design task:
[20261218-forms-design-todo.md](../../../active/20261218-forms-design-todo.md)

Implement the Forms MVP end to end in one PR on branch `forms-design`,
built by parallel agents with disjoint file ownership. Shared contract:
`@wafflebase/core/forms` (`packages/core/src/forms/`), already landed —
types, `formPages`/`nextPageIndex`/`formPath`, `validateFormAnswers`,
`formatFormAnswer`, theme presets. Agents import it; only the lead edits it.

## Decisions taken for the MVP

- OPEN-2: applied submissions stay in the inbox 30 days, then are deleted.
- OPEN-3: at the sheet budget the author acts (link a new sheet); the inbox
  keeps accepting meanwhile. No auto-rollover.
- OPEN-4: builder route `/q/:id`; respondent route `/r/:publicId`.
- The link (form → sheet tab) and publication live in Postgres; the form
  definition lives in the `form-<id>` Yorkie document. The backend reads
  the definition from Yorkie on publish (the client never sends it).
- Response tab meta lives on the sheet tab: `tabs[tabId].form = { formId,
  columns: { [questionId]: colId }, timestampColId, lastAppliedSeq }`.

## REST contract (`/api/v1`)

Authenticated (JWT or API key), workspace-scoped:
`/workspaces/:workspaceId/forms/:documentId`
- `GET` → `FormStatus`
- `POST /publish` → `FormStatus` (reads the Yorkie definition, snapshots it)
- `POST /link` body `{ sheetId?: string }` → `FormStatus` (new sheet titled
  "<form title> (Responses)" in the form's folder when absent; adds a
  "Form responses" tab with the header row)
- `GET /responses?offset&limit` → `FormResponsesPage` (reads the tab)

Public (optional auth): `/public/forms/:publicId`
- `GET` → `PublicFormView` (404 unknown/unpublished; 401 `{code:
  'sign-in-required'}` for `members` without a member session)
- `POST /responses` body `FormSubmitRequest` → `202 FormSubmitResponse`;
  `422 { errors }` on validation; `409` closed or already responded.

## Work packages (file ownership)

- [x] **WP1 sheets** — `appendWorksheetRows(ws, rows)` (fresh row ids
      inserted after the last row holding data; cells keyed by col id) and
      `appendWorksheetColumns(ws, count)`; Yorkie concurrency tests (append vs
      sort / row insert / row delete / concurrent append). Owns
      `packages/sheets/**`.
- [x] **WP2 backend** — Prisma `FormPublication`, `FormLink`,
      `FormSubmission` + migration; `src/form/**` (controllers, service,
      materializer worker batched per sheet, idempotent by `lastAppliedSeq`,
      30-day cleanup); per-form submit throttle, honeypot, payload cap;
      `app.module.ts` registration. Owns `packages/backend/prisma/**`,
      `packages/backend/src/form/**`, `app.module.ts`.
- [x] **WP3 type registration** — `form` across backend document lists,
      core `DOCUMENT_ROUTES` (`q`), frontend type lists, menus, icons,
      colors, i18n labels, App routes, shared viewer, CLI type union (also
      add the missing `board`). Owns every registration site listed in
      forms.md "Registration footprint" except `mcp/tools.ts`.
- [x] **WP4 builder** — `packages/frontend/src/app/forms/` (except
      `renderer/`, `respond/`, `responses/`): `form-detail.tsx` (default
      export), Yorkie form store, outline / inspector / preview, theme panel,
      settings tab, publish/link actions; `src/api/forms.ts`;
      `src/types/form-document.ts`.
- [x] **WP5 respondent + responses** — `src/app/forms/renderer/`
      (`FormRenderer`, shared by preview and respondent page),
      `src/app/forms/respond/form-respond-page.tsx` (default export),
      `src/app/forms/responses/` (`FormResponsesTab`), `src/api/public-forms.ts`.
- [x] **WP6 agents + docs** — CLI `forms` commands, MCP form tools (owns
      `packages/backend/src/mcp/tools.ts`), documentation page.
- [x] **Integration** — wire WP4↔WP5, run `pnpm verify:fast`, fix.
- [x] **Self-review** and PR. (#1313)

## Review

- Six agents built WP1–WP6 in parallel on disjoint files against the
  `@wafflebase/core/forms` contract; two follow-up rounds closed the gaps
  they reported (definition GET/PUT, server-built `respondUrl`, header sync
  on rename, CLI/MCP definition support).
- Integration fixes: definition routes were missing from the controller;
  the plugin route table lacked `q`; the MCP tool count spec; the responses
  page cap (500) was below what the summary and MCP request (1000); the
  anonymous submit limit (10/min/IP) would lock out an office behind NAT,
  so anonymous respondents get 60/min/IP and members keep 10/min.
- End to end on a local stack (isolated DB, real Yorkie): create → PUT
  definition → publish → link → public submit (valid, 422, honeypot) →
  materialized rows; 50 concurrent submissions landed exactly once; a
  question rename re-titled its header; builder, settings, responses,
  respondent page (390px) and the response sheet checked in a browser.
