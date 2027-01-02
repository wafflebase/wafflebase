# Forms

> Documentation index: https://wafflebase.io/docs/llms.txt

Reference for the `forms` commands, which create, publish, and read responses of [forms](https://wafflebase.io/docs/forms/index.md).

Conventions: `<doc-id>` is the form's document ID. `<public-id>` is the ID in the respondent link, `publication.publicId` in `forms status`. `form` works as an alias, so `wafflebase form status` is the same as `wafflebase forms status`. Every command accepts `--dry-run`. On a document that isn't a form, the commands fail with `400 Forms are only available on form documents; ...`.

```bash
wafflebase forms create --title "Team offsite" --from-json offsite.json
wafflebase forms publish <doc-id>
wafflebase forms status <doc-id>
wafflebase forms responses <doc-id> --format table
```

These four commands create a form from a definition file, publish it, print its link and counts, and list its responses.

## Create a form

```bash
wafflebase forms create --title "Equipment request"
wafflebase forms create --title "Team offsite" --from-json offsite.json
```

| Flag | Description | Default |
|---|---|---|
| `--title <title>` | Document title. Required. Also the form title when the definition has none. | |
| `--from-json <file>` | A [definition](#form-definition) to store in the new form | an empty form |

Prints the new document row. With `--from-json` it also has `definition`, the definition as the server stored it.

- The file is read and checked as JSON before anything is created, so a bad file leaves no empty form behind.
- If the server rejects the definition, the form still exists. The CLI prints its ID on standard error; fix the file and run `forms set`.
- With `--dry-run`, it prints both requests. The second names the form `:id`, because the ID doesn't exist yet.

You can also create a form with `POST /documents` and `"type": "form"`; see [Create a document](https://wafflebase.io/docs/developers/api/documents-and-folders.md#create-a-document).

## Read and replace the definition

```bash
wafflebase forms get <doc-id> > form.json
# edit form.json
wafflebase forms set <doc-id> --from-json form.json
```

| Command | What it does |
|---|---|
| `forms get <doc-id>` | Prints the draft definition: what the builder shows now, including edits not yet published. |
| `forms set <doc-id> --from-json <file>` | Replaces the whole draft with the file and prints the definition as stored. |

`forms set` doesn't merge: fields you leave out get their defaults, and items you leave out are removed. Respondents see the change after the next `forms publish`. An invalid definition is rejected with `400 Invalid form definition: <path> <problem>`, for example `Invalid form definition: items[2].options[0].id is a duplicate`.

::: warning Edits made in the builder at the same moment can be lost
`forms set` replaces the draft as a whole. Run `forms get` right before you edit, and tell teammates editing the form in the browser.
:::

## Publish a form

```bash
wafflebase forms publish <doc-id>
```

Publishes the current draft and prints the [status](#form-status). The first publish creates the respondent link; later ones keep it and add 1 to `publication.version`. Publishing doesn't create a response sheet; run [`forms link`](#link-a-response-sheet) for that.

- A draft without a question is `400 A form needs at least one question`.
- A `datetime` question whose dates and weekdays allow no day is `400`, for example `Invalid form definition: items[3].dateTime.weekdays match no day between start and end`.
- At most 20 questions in a form can have a seat `capacity`.

There is no command to close or reopen a form, or to change its notifications or time zone. Use [`PUT /live-settings`](https://wafflebase.io/docs/developers/api/forms.md#change-live-settings) or the form's **Settings** tab.

## Link a response sheet

```bash
wafflebase forms link <doc-id>
wafflebase forms link <doc-id> --sheet <sheet-id>
```

| Flag | Description | Default |
|---|---|---|
| `--sheet <sheet-id>` | Add the responses tab to this existing sheet | a new sheet |

Without `--sheet`, it creates a sheet named `<form title> (Responses)` in the form's folder. Either way it adds a **Form responses** tab with a **Timestamp** column and one column per question, and prints the [status](#form-status). Linking again moves the link: the old tab keeps its rows and stops getting new ones. A `--sheet` that isn't a sheet is `400 Form responses can only be linked to a sheet; ...`.

## Form status

```bash
wafflebase forms status <doc-id>
```

```json
{
  "documentId": "4b1f0c7e-2d9a-4c1e-9f5b-8a6d3e2c1b0a",
  "publication": {
    "publicId": "7d2e9a40-1c3b-4f6e-8a5d-0b9c2e4f6a81",
    "version": 3,
    "publishedAt": "2026-12-18T09:30:00.000Z",
    "accepting": true,
    "audience": "members"
  },
  "link": { "sheetId": "9c3e5a12-...", "tabId": "tab-2", "sheetTitle": "Team offsite (Responses)" },
  "respondUrl": "https://app.example.com/r/7d2e9a40-1c3b-4f6e-8a5d-0b9c2e4f6a81",
  "counts": { "pending": 1, "applied": 41 },
  "capacity": { "used": 182044, "budget": 8000000 }
}
```

| Field | Description |
|---|---|
| `publication` | The published version, or `null` before the first publish. `audience` is `members` or `link`. |
| `link` | The linked sheet and tab, or `null` when none is linked |
| `respondUrl` | The respondent link. `null` until the form is published, and also when the server has no `FRONTEND_URL` set. |
| `counts` | `pending`: responses accepted but not yet written to the sheet. `applied`: responses written. |
| `capacity` | How full the linked sheet is, in bytes, against the budget the form warns at. `null` until measured. |

`forms publish` and `forms link` print the same shape.

## Read responses

```bash
wafflebase forms responses <doc-id> --limit 100 --offset 200
wafflebase forms responses <doc-id> --format csv > responses.csv
```

| Flag | Description | Default |
|---|---|---|
| `--limit <n>` | Responses per page, 1 to 1,000 | `50` |
| `--offset <n>` | Responses to skip | `0` |

Reads the linked tab, oldest response first. With `--format json` or `yaml`, it prints the page as the server sends it: `columns` (`key` and `title`, with **Timestamp** first), `rows` of cell text, `rowIds`, `anchorColId`, and `total`. With `--format table` or `csv`, it prints one row per response keyed by column title; a repeated title gets a number, such as `Notes (2)`.

- Answers are the text in the sheet, so an edited cell reads as edited. Choice answers are option labels; checkbox answers are joined with commas.
- Columns you added to the tab yourself are left out.
- A form with no linked sheet returns an empty page with `total` `0`.

## Submit a response

```bash
wafflebase forms submit <public-id> --answers '{"q-name": "Alice", "q-mode": "o-person"}'
wafflebase forms submit <public-id> --answers answers.json
```

| Flag | Description |
|---|---|
| `--answers <json\|file>` | A JSON object of question ID to answer, or a path to a file holding one. Required. |

Submits one response to the published form and prints `{ "accepted": true, "seq": 42 }`. For a `datetime` question with a seat limit, it also prints `bookings`, such as `{ "q-arrival": { "status": "waitlisted", "position": 2 } }`.

Write each answer as a string, or an array of strings for checkboxes:

| Question type | Answer |
|---|---|
| `short`, `paragraph` | The text, up to 1,000 or 10,000 characters |
| `choice`, `dropdown` | One option ID |
| `checkboxes` | An array of option IDs |
| `scale`, `rating` | A whole number as a string, such as `"4"` |
| `date` | `YYYY-MM-DD` |
| `time` | `HH:MM` |
| `datetime` | `YYYY-MM-DD HH:MM`, in the form's time zone |

- An argument that starts with `{` is read as JSON; anything else is a file path. A saved request body, `{ "answers": { ... } }`, also works.
- Answers to unknown IDs, and to questions a branch skips, are ignored.
- A form for workspace members needs a browser session from `wafflebase login`. An API key isn't accepted here, so the request counts as anonymous and fails with `AUTH_ERROR`.

## Form definition

A definition is one JSON object. `forms get` on a form built in the browser is the easiest way to get one. Only `items` needs content; every other field has a default.

```json
{
  "title": "Team offsite",
  "description": "Tell us how you'll join.",
  "items": [
    { "id": "q-name", "kind": "question", "type": "short", "title": "Your name", "required": true },
    {
      "id": "q-mode", "kind": "question", "type": "choice", "title": "How will you join?", "required": true,
      "options": [
        { "id": "o-person", "label": "In person", "goTo": { "kind": "section", "sectionId": "s-travel" } },
        { "id": "o-remote", "label": "Remotely", "goTo": { "kind": "submit" } }
      ]
    },
    { "id": "s-travel", "kind": "section", "title": "Travel", "next": { "kind": "submit" } },
    {
      "id": "q-arrival", "kind": "question", "type": "datetime", "title": "Pick an arrival slot", "required": true,
      "dateTime": {
        "start": "2027-03-01", "end": "2027-03-05", "weekdays": [1, 2, 3, 4, 5],
        "from": "09:00", "to": "17:00", "step": 30, "capacity": 4, "waitlist": true
      }
    }
  ],
  "theme": { "preset": "denim", "fonts": "sans", "background": "tinted" },
  "settings": {
    "audience": "members", "oneResponsePerMember": true, "accepting": true,
    "confirmationMessage": "Thanks, see you there.", "closedMessage": "Registration is closed.",
    "timeZone": "America/New_York", "notify": true
  }
}
```

This form asks for a name and how the person joins. In-person answers go on to a **Travel** page with a bookable arrival slot; remote answers submit right away.

### Keep IDs stable

Every item and option has an `id` that ties its answers to a sheet column. When you edit a definition, keep the IDs of existing questions and options, and give new ones IDs that haven't been used in the form before. A changed ID starts a new column. IDs are non-empty strings up to 64 characters and must be unique within the form (options: within their question).

### Items

`items` is the questions and sections in order. A section starts a new page that holds the questions after it; questions before the first section are on page one.

| Field | Applies to | Description |
|---|---|---|
| `id` | All | Stable ID |
| `kind` | All | `question` or `section` |
| `title`, `description` | All | Title and help text |
| `type` | Questions | `short`, `paragraph`, `choice`, `checkboxes`, `dropdown`, `scale`, `rating`, `date`, `time`, or `datetime` |
| `required` | Questions | Default `false` |
| `options` | `choice`, `checkboxes`, `dropdown` | Array of `{ id, label, goTo? }` |
| `branching` | `choice`, `dropdown` | `false` keeps the `goTo` targets but ignores them. Left out, branching is on when any option has a `goTo`. |
| `scale` | `scale` | `{ min, max, minLabel?, maxLabel? }`: `min` is 0 or 1, `max` 2 to 10. Default 1 to 5. |
| `rating` | `rating` | `{ max }`: 3 to 10 stars. Default 5. |
| `validation` | `short`, `paragraph` | `{ "kind": "number" \| "length", min?, max? }`, `{ "kind": "email" }`, `{ "kind": "url" }`, or `{ "kind": "regex", "pattern" }` with a pattern up to 200 characters. The server doesn't check `regex`; only the respondent page does. |
| `dateTime` | `datetime` | See [Date and time ranges](#date-and-time-ranges) |
| `next` | Sections | Where this page goes when no answer branches |

`goTo` and `next` take `{ "kind": "next" }`, `{ "kind": "submit" }`, or `{ "kind": "section", "sectionId": "<id>" }`. The server doesn't check that `sectionId` names a section; the builder's outline warns about a missing target. See [Add sections and branches](https://wafflebase.io/docs/forms/sections-and-branching.md).

### Date and time ranges

| Field | Description |
|---|---|
| `start` | First allowed date, `YYYY-MM-DD`, or `today`. Left out: no lower bound. |
| `end` | Last allowed date. Left out: no upper bound. |
| `weekdays` | Allowed days, `0` (Sunday) to `6`. Left out: every day. |
| `from`, `to` | First slot and the end of the last one, `HH:MM`. `to` may be `24:00`. |
| `step` | Minutes between slots: `15`, `30`, or `60` |
| `capacity` | People per slot, 1 to 1,000. Left out: no limit. |
| `waitlist` | With `capacity`, a full slot keeps taking answers as a waitlist |

Times are in the form's time zone. See [Date and time questions](https://wafflebase.io/docs/forms/date-and-time.md).

### Theme and settings

| Field | Description | Default |
|---|---|---|
| `theme.preset` | `maple`, `denim`, `leaf`, `berry`, `charcoal`, or `plain` | `maple` |
| `theme.headerImage` | An image uploaded to this workspace, as the `url` from [`POST /images`](https://wafflebase.io/docs/developers/api/documents-and-folders.md#upload-an-image) | none |
| `theme.accent` | An accent color from the builder's swatches; anything else falls back to the preset's | preset's |
| `theme.fonts` | `sans` (Modern), `serif-title` (Editorial), or `rounded` (Friendly) | Modern |
| `theme.background` | `plain` or `tinted` | |
| `settings.audience` | `members` (sign-in required) or `link` (anyone with the link) | `members` |
| `settings.oneResponsePerMember` | Allow each member one response. Members forms only. | `false` |
| `settings.accepting` | Accept responses | `true` |
| `settings.confirmationMessage`, `settings.closedMessage` | Shown after submitting, and while the form is closed | empty |
| `settings.timeZone` | IANA time zone, such as `Asia/Seoul` | UTC |
| `settings.notify` | Notify the author of new responses | off |

## Errors

| Code | What it means | Try this |
|---|---|---|
| `INVALID_ARGUMENT` | The `--from-json` or `--answers` file can't be read or isn't a JSON object, an answer isn't a string or array of strings, or `--limit` or `--offset` isn't a whole number | Fix the file or flag. |
| `INVALID_ANSWERS` | The form rejected the answers. `message` lists each question ID and its problem: `required`, `invalid-option`, `invalid-value`, `too-long`, `number`, `length`, `email`, `url`, or `out-of-range`. | Fix the named answers and submit again. |
| `HTTP_ERROR` | Another rejected request. `message` starts with the status, such as `HTTP 409: This form is no longer accepting responses`. | See the status codes below. |
| `AUTH_ERROR` | A members form was answered without a browser session, or your credentials were rejected | Run `wafflebase login`. |

`forms submit` fails with these statuses:

| Status | Cause |
|---|---|
| `404` | No published form has this ID, it was deleted, or you aren't a member of a members form's workspace |
| `409` | The form is closed, you already responded to a one-response form, or a chosen slot is full and has no waitlist |
| `413` | The request is over 64 KB |
| `429` | Too many submissions: 10 a minute per member per form, or 60 a minute per IP address per form for anyone-with-the-link forms |

Other errors and exit codes are in [Automation and agents](https://wafflebase.io/docs/developers/cli/automation.md#handle-errors-and-exit-codes).

## Limits

- A definition holds up to 500 items, 500 options per question, and 1 MB in total. Titles, descriptions, and messages are up to 10,000 characters.
- `forms responses` reads up to 1,000 responses per page.
- Submitted responses reach the sheet within a few seconds; until then they count as `pending`.

## Related

- [Build a form](https://wafflebase.io/docs/forms/build-a-form.md) to design questions in the builder.
- [Publish a form and collect responses](https://wafflebase.io/docs/forms/collect-responses.md) for publishing and the response sheet.
- [Forms API](https://wafflebase.io/docs/developers/api/forms.md) for the HTTP endpoints behind these commands.
- [Documents and notes](https://wafflebase.io/docs/developers/cli/documents.md) to copy, move, and delete forms.
