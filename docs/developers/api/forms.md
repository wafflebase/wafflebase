# Forms

> Documentation index: https://wafflebase.io/docs/llms.txt

Endpoints to read and replace a form's definition, publish it, open or close it, link a response sheet, read responses, and submit responses to a published form.

There are two groups:

- **Author endpoints** under `$WFB_API/workspaces/$WS/forms/$DOC`, where `$DOC` is a document of type `form`. They take an API key or a session like every workspace route; `PUT` and `POST` need the `write` scope. Authentication and error shapes are on the [REST API overview](https://wafflebase.io/docs/developers/api/index.md).
- **Public endpoints** under `$WFB_API/public/forms/<publicId>`, which respondents use. They need no workspace and no API key.

The CLI equivalents are the [`wafflebase forms`](https://wafflebase.io/docs/developers/cli/forms.md) commands.

## Conventions

- Create a form with [`POST /documents`](https://wafflebase.io/docs/developers/api/documents-and-folders.md#create-a-document) and `"type": "form"`. Copy, move, trash, and version it with the other [document endpoints](https://wafflebase.io/docs/developers/api/documents-and-folders.md).
- Called on a document that isn't a form, every author endpoint returns `400 Forms are only available on form documents; "<id>" is a "<type>" document.`
- Respondents see the version you last published. Definition changes reach them after the next publish; [live settings](#change-live-settings) apply at once.
- The definition's JSON shape is the same one the CLI uses; see [Form definition](https://wafflebase.io/docs/developers/cli/forms.md#form-definition).

## Status

### Get a form's status

`GET /forms/<documentId>`

```bash
curl -s -H "Authorization: Bearer $WFB_KEY" "$WFB_API/workspaces/$WS/forms/$DOC"
```

This returns the form's publication, linked sheet, and response counts:

```json
{
  "documentId": "4b1f0c7e-2d9a-4c1e-9f5b-8a6d3e2c1b0a",
  "publication": { "publicId": "7d2e9a40-1c3b-4f6e-8a5d-0b9c2e4f6a81", "version": 3, "publishedAt": "2026-12-18T09:30:00.000Z", "accepting": true, "audience": "members" },
  "link": { "sheetId": "9c3e5a12-7b44-4f0e-8d1a-2f6b9e0c4d77", "tabId": "tab-2", "sheetTitle": "Team offsite (Responses)" },
  "respondUrl": "https://app.example.com/r/7d2e9a40-1c3b-4f6e-8a5d-0b9c2e4f6a81",
  "counts": { "pending": 1, "applied": 41 },
  "capacity": { "used": 182044, "budget": 8000000 }
}
```

| Field | Description |
|---|---|
| `publication` | `null` before the first publish. `publicId` is the ID in the respondent link and stays the same across publishes. `audience` is `members` or `link`. |
| `link` | The linked sheet and its responses tab, or `null` |
| `respondUrl` | `<FRONTEND_URL>/r/<publicId>`. `null` until published, or when the server has no `FRONTEND_URL`. |
| `counts` | `pending`: accepted but not yet written to the sheet. `applied`: written. |
| `capacity` | Bytes used in the linked sheet against the budget the form warns at, or `null` until measured |

Publish, live settings, and link return this same status.

## Definition

### Read the definition

`GET /forms/<documentId>/definition`

Returns the draft definition: what collaborators see in the builder now, including unpublished edits.

### Replace the definition

`PUT /forms/<documentId>/definition`

Send a whole [definition](https://wafflebase.io/docs/developers/cli/forms.md#form-definition). It replaces the draft and returns the definition as stored.

```bash
curl -s -X PUT \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d @offsite.json \
  "$WFB_API/workspaces/$WS/forms/$DOC/definition"
```

This replaces the draft with the contents of `offsite.json`.

- Fields you leave out get their defaults, and unknown fields are dropped. Items you leave out are removed.
- Keep the IDs of existing questions and options so their answers stay in the same sheet columns.
- An invalid definition is `400 Invalid form definition: <path> <problem>`, for example `Invalid form definition: items[1].type is not a question type`. A definition over 1 MB is `400 Form definition is too large`.
- A draft without questions is allowed; publishing needs one.

::: warning This replaces the whole draft
Edits a teammate makes in the builder at the same moment can be lost. Read the definition right before you change it.
:::

## Publish

### Publish a form

`POST /forms/<documentId>/publish`

Publishes the current draft and returns the [status](#get-a-form-s-status). The first publish creates `publicId`; later ones keep it and add 1 to `version`. Publishing doesn't link a response sheet; call [Link a response sheet](#link-a-response-sheet) for that.

| Status | Cause |
|---|---|
| `400 A form needs at least one question` | The draft has no question |
| `400 Invalid form definition: items[<n>].dateTime.weekdays match no day between start and end` | A `datetime` question allows no day. `dateTime.end must not be before start` is the same kind of error |
| `400 Invalid form definition: items[<n>].dateTime.capacity may be set on at most 20 questions` | More than 20 questions have a seat limit |

### Change live settings

`PUT /forms/<documentId>/live-settings`

Changes settings on the published form at once, without publishing the draft. Send at least one field:

| Field | Type | Description |
|---|---|---|
| `accepting` | boolean | `false` closes the form; `true` reopens it |
| `closedMessage` | string | Shown while the form is closed, up to 10,000 characters |
| `notify` | boolean | Notify the author of new responses |
| `timeZone` | string or `null` | IANA time zone for the sheet's **Timestamp** column and `datetime` questions. `null` means UTC |

```bash
curl -s -X PUT \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"accepting": false, "closedMessage": "Registration is closed."}' \
  "$WFB_API/workspaces/$WS/forms/$DOC/live-settings"
```

This closes the form and sets the message respondents see. Returns the status.

| Status | Cause |
|---|---|
| `400 Give at least one of 'accepting', 'closedMessage', 'notify', 'timeZone'` | No known field in the body |
| `400 'accepting' must be a boolean` | A field has the wrong type. `'timeZone' must be an IANA time zone or null` and `'closedMessage' is too long` are similar |
| `409` `{ "code": "not-published" }` | The form was never published. Change the draft's `settings` instead |

`PUT /forms/<documentId>/accepting` is an older name for this endpoint and takes the same body.

## Responses

### Link a response sheet

`POST /forms/<documentId>/link`

| Field | Type | Required | Description |
|---|---|---|---|
| `sheetId` | string | No | An existing sheet in the workspace. Without it, a new sheet named `<form title> (Responses)` is created in the form's folder |

Adds a **Form responses** tab with a **Timestamp** column and one column per question, and returns the status. Linking again moves the link; the old tab keeps its rows and gets no new ones.

- A `sheetId` that isn't a sheet is `400 Form responses can only be linked to a sheet; ...`.
- An empty `sheetId` is `400 'sheetId' must be a non-empty string`.

### List responses

`GET /forms/<documentId>/responses`

| Query | Description |
|---|---|
| `offset` | Responses to skip. Default 0 |
| `limit` | 1 to 1,000. Default 50 |

```bash
curl -s -H "Authorization: Bearer $WFB_KEY" \
  "$WFB_API/workspaces/$WS/forms/$DOC/responses?limit=2"
```

This reads the first two responses from the linked tab:

```json
{
  "columns": [
    { "key": "timestamp", "title": "Timestamp" },
    { "key": "q-name", "title": "Your name" },
    { "key": "q-mode", "title": "How will you join?" }
  ],
  "rows": [
    ["2026-12-18 10:02:11", "Alice", "In person"],
    ["2026-12-18 10:05:47", "Bob", "Remotely"]
  ],
  "rowIds": ["r8", "r9"],
  "anchorColId": "c1",
  "total": 42
}
```

| Field | Description |
|---|---|
| `columns` | `key` is `timestamp` or a question ID; `title` is the header cell's text |
| `rows` | Cell text, one array per response, oldest first, in `columns` order |
| `rowIds` | The sheet row of each entry in `rows` |
| `anchorColId` | A column ID in the tab, for linking to a row. `null` when unlinked |
| `total` | Responses in the tab |

Values come from the sheet, so edited cells read as edited, and columns you added yourself are left out. A form with no linked sheet returns empty arrays and `total` `0`. Responses that are still `pending` in the status aren't in the tab yet. An out-of-range `limit` is `400 'limit' must be an integer from 1 to 1000`.

## Public endpoints

Respondents use these to load and answer a published form. Paths are relative to `$WFB_API/public/forms/<publicId>`.

For a form with audience `members`, the caller must be signed in, with the session cookie or the bearer token from `wafflebase login`, and belong to the form's workspace. API keys aren't accepted here. Without a session the answer is `401` `{ "code": "sign-in-required" }`; a signed-in non-member gets `404 Form not found`. A form with audience `link` takes anyone and doesn't record who responded.

### Load a form

`GET /`

```json
{
  "publicId": "7d2e9a40-1c3b-4f6e-8a5d-0b9c2e4f6a81",
  "version": 3,
  "workspaceName": "Acme",
  "definition": { "title": "Team offsite", "items": [ ... ], "theme": { ... }, "settings": { ... } },
  "accepting": true,
  "alreadyResponded": false
}
```

`definition` is the published one. `accepting` is `false` while the form is closed. `alreadyResponded` is `true` when a member has already answered a one-response form. An unknown or deleted form is `404 Form not found`.

### Count booked slots

`GET /slots?from=<YYYY-MM-DD>&to=<YYYY-MM-DD>`

Returns bookings for each `datetime` question that has a seat limit, by question ID and then by slot. Slots with no bookings are left out:

```json
{ "q-arrival": { "2027-03-01 09:00": { "booked": 4, "waiting": 1 }, "2027-03-01 09:30": { "booked": 2, "waiting": 0 } } }
```

- `from` and `to` are inclusive and at most 31 days apart. Otherwise it's `400`, for example `The window may span at most 31 days`.
- A closed form still answers, so a page can show what was taken.

### Submit a response

`POST /responses`

| Field | Type | Required | Description |
|---|---|---|---|
| `answers` | object | Yes | Question ID to answer. Each answer is a string, or an array of option IDs for checkboxes. Formats are in [Submit a response](https://wafflebase.io/docs/developers/cli/forms.md#submit-a-response) |
| `website` | string | No | Reserved. Leave it out |
| `version` | integer | No | The `version` the respondent loaded. When it isn't the current one, the response is refused so they can review the updated form |

```bash
curl -s -X POST -H "Content-Type: application/json" \
  -d '{"answers": {"q-name": "Carol", "q-mode": "o-remote"}, "version": 3}' \
  "$WFB_API/public/forms/7d2e9a40-1c3b-4f6e-8a5d-0b9c2e4f6a81/responses"
```

This submits one response to a form open to anyone with the link. It returns `202`:

```json
{ "accepted": true, "seq": 43 }
```

For a `datetime` question with a seat limit, the response also has `bookings`, such as `{ "q-arrival": { "status": "confirmed" } }` or `{ "status": "waitlisted", "position": 2 }`. The response reaches the sheet within a few seconds. Answers to unknown IDs, and to questions a branch skips, are dropped.

| Status | Body or message | Cause |
|---|---|---|
| `400` | `'answers' must be an object`, `'answers.<id>' must be a string or an array of strings`, `'version' must be an integer` | Malformed body |
| `401` | `{ "code": "sign-in-required" }` | A members form without a session |
| `404` | `Form not found` | Unknown or deleted form, or a non-member on a members form |
| `409` | `{ "code": "closed" }` | The form isn't accepting responses |
| `409` | `{ "code": "already-responded" }` | This member already answered a one-response form |
| `409` | `{ "code": "form-updated", "version": 4 }` | The form was republished; `version` is the current one. Load it and submit again |
| `409` | `{ "code": "slot-full", "questionId": "q-arrival" }` | The chosen slot is full and has no waitlist |
| `413` | `Response is too large` | The body is over 64 KB |
| `422` | `{ "errors": { "q-name": "required" } }` | Answers that don't fit the form. Each value is `required`, `invalid-option`, `invalid-value`, `too-long`, `number`, `length`, `email`, `url`, or `out-of-range` |
| `429` | `Too many responses; try again in a minute` | Over the rate limit |

Validation rules of kind `regex` are checked only on the respondent page, not here.

## Rate limits

The usual 120 requests per minute per IP address apply to every route. The public endpoints add limits per form:

| Route | Limit |
|---|---|
| `POST /responses`, members form | 10 a minute per member |
| `POST /responses`, link form | 60 a minute per IP address |
| `GET /slots` | 60 a minute per member, or per IP address when signed out |

There is no CAPTCHA.

## Limits

- A definition holds up to 500 items and 500 options per question. IDs are up to 64 characters. Titles, descriptions, and messages are up to 10,000 characters. The whole definition is up to 1 MB.
- A short answer holds up to 1,000 characters and a paragraph up to 10,000.
- No webhook event fires for a new response. Poll [Get a form's status](#get-a-form-s-status) and compare `counts`, then read [responses](#list-responses).

## Related

- [`wafflebase forms`](https://wafflebase.io/docs/developers/cli/forms.md) to do the same from the terminal, and the definition format.
- [Publish a form and collect responses](https://wafflebase.io/docs/forms/collect-responses.md) for the same flow in the browser.
- [Documents and folders](https://wafflebase.io/docs/developers/api/documents-and-folders.md) to create, copy, and version forms.
- [Use the MCP server](https://wafflebase.io/docs/developers/mcp.md) to let an agent build and publish forms.
