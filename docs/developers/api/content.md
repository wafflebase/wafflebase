# Document content

> Documentation index: https://wafflebase.io/docs/llms.txt

Endpoints to read and replace the content of docs, decks, notes, and boards, edit blocks and text in place, edit a deck's slides, and work with comment threads.

Paths are relative to `$WFB_API/workspaces/$WS/documents/$DOC`. Authentication and error shapes are on the [REST API overview](https://wafflebase.io/docs/developers/api/index.md). For sheets, use the [Sheets](https://wafflebase.io/docs/developers/api/sheets.md) endpoints instead. The CLI equivalents are `wafflebase docs content` and `docs set-content`; see [Replace a doc's content from JSON](https://wafflebase.io/docs/developers/cli/documents.md#replace-a-doc-s-content-from-json).

## Read and replace content

### Read content

`GET /content`

Returns the whole document as JSON. The shape depends on the document type:

| Type | Response |
|---|---|
| `doc` | `{ blocks, header?, footer?, pageSetup?, styles? }`: the body blocks, header and footer, page size and margins, and the named paragraph styles |
| `slides` | `{ meta, themes, masters, layouts, slides, guides }` |
| `note` | `{ content }`: the whole note as one Markdown string |
| `board` | `{ meta, elements }`: the board title and every element on it |

A sheet, PDF, image, or file document returns `409` with the `TYPE_MISMATCH` body shown on the [overview](https://wafflebase.io/docs/developers/api/index.md#errors).

```bash
curl -s -H "Authorization: Bearer $WFB_KEY" \
  "$WFB_API/workspaces/$WS/documents/$DOC/content" > launch-plan.json
```

This saves a doc's content to a file you can edit and send back.

### Replace content

`PUT /content`

Replaces the whole document with the JSON you send, and returns it. Request bodies are limited to 25 MB by default.

::: warning PUT replaces everything
Anything a collaborator changes between your `GET` and your `PUT` is lost, and every optional field you leave out is cleared. Always `GET` the content, edit what comes back, and `PUT` all of it. To change part of a document without replacing the rest, use the [doc and note](#edit-docs-and-notes-in-place), [slide](#slides), or [board](https://wafflebase.io/docs/developers/api/board.md) endpoints instead.
:::

```bash
curl -s -X PUT \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d @launch-plan.json \
  "$WFB_API/workspaces/$WS/documents/$DOC/content"
```

The body's shape must match the document's type:

| Body has | Treated as | Required fields |
|---|---|---|
| A `slides` array | Deck | `meta` with `title`, `themeId`, and `masterId`; `themes`, `masters`, `layouts`, and `slides` arrays |
| A `blocks` array | Doc | `blocks` |
| An `elements` array | Board | `meta` with a non-empty `title`; `elements` |
| A `content` string | Note | `content` |

A body with none of these is `400 Invalid content payload: ...`. A body of one kind sent to another type of document is `400 Body shape '<shape>' does not match document type '<type>'`.

What leaving a field out does:

| Type | Field left out | Result |
|---|---|---|
| Doc | `header`, `footer` | Removed |
| Doc | `pageSetup` | Reset to the default page size and margins |
| Doc | `styles`, or `{}` | Named styles reset to the defaults |
| Deck | `guides` | Every ruler guide removed |
| Deck | `meta.unit`, `meta.pxPerPt`, `meta.slideHeight`, `meta.recentColors` | Removed. A deck imported from PowerPoint loses its font scale and slide size |
| Board | `meta.unit`, `meta.recentColors` | Removed |

### What is checked

The API checks the structure it needs to store the content and refuses anything else with a `400` naming the path, such as `Invalid block at blocks[3]: 'style.alignment' must be one of ...`.

- **Doc.** `header` and `footer`, when present, are `{ blocks, marginFromEdge? }`. Every block, including blocks in the header, footer, and table cells, needs a non-empty `id`, a `type`, and a `style` object. A block other than a table needs an `inlines` array whose entries have `text` and `style`. A `table` block needs `tableData` with `columnWidths` and `rows`, and every cell needs `blocks` and `style`.
- **Deck.** Every slide needs `id`, `layoutId`, a `background` object, and `elements` and `notes` arrays. Every element on a slide needs `id`, `type`, and a `frame` object. Text inside slide elements, group children, and layout placeholders gets the same block checks as a doc. Groups may nest up to 32 levels. Entries in `themes` and `masters` are stored without inspection. Missing empty parts, such as a text box with no `blocks`, are filled in, so the response can include fields you did not send. A field of the wrong type is still `400`.
- **Board.** Every element is checked like a deck element. `meta.unit` must be `in` or `cm`.

The nested shapes are the editors' own. The reliable way to learn one is to build the content in the editor, `GET` it, and change what you need.

## Edit docs and notes in place

These change only the blocks or text they name, so edits that collaborators make elsewhere at the same time are kept. Called on the wrong document type, they return `400 content/<route> supports 'doc' documents only; this document is '<type>'` (or `'doc' and 'note'` for replace-text).

A doc has one body and no tabs. The doc routes accept a `tabId`, but any non-empty value is `400 This document has a single body and no tabs; omit tabId`.

### List blocks

`GET /content/blocks`

Returns the top-level blocks of a doc's body, in order, each with a stable ID:

```json
{
  "blocks": [
    { "id": "block-1762075200000-1", "type": "heading", "text": "Launch plan", "headingLevel": 1 },
    { "id": "block-1762075200000-2", "type": "paragraph", "text": "We ship on Friday." },
    { "id": "block-1762075200000-3", "type": "list-item", "text": "Write the notes", "listKind": "unordered", "listLevel": 0 }
  ]
}
```

| Field | Description |
|---|---|
| `id` | Block ID, for [Insert blocks](#insert-blocks) and [Delete a block](#delete-a-block) |
| `type` | Block type, such as `paragraph`, `heading`, `list-item`, or `table` |
| `text` | Plain text. A table joins cells with `\t` and rows with `\n` |
| `headingLevel` | Headings only |
| `listKind`, `listLevel` | List items only |

Blocks in the header, footer, and table cells are not listed.

### Insert blocks

`POST /content/blocks`

Parses Markdown into blocks and inserts them without touching the others.

| Field | Type | Required | Description |
|---|---|---|---|
| `markdown` | string | Yes | 1 to 200,000 characters |
| `afterBlockId` | string | No | Insert after this block |
| `position` | string | No | `start` or `end`. Default `end` |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"markdown": "## Risks\n\n- Vendor delay\n- Budget", "afterBlockId": "block-1762075200000-2"}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/content/blocks"
```

This adds a heading and a two-item list after the second block. It answers `201` with the new block IDs, in order:

```json
{ "blockIds": ["block-1765702800000-81726354", "block-1765702800000-90817263", "block-1765702800000-11223344"] }
```

- Sending both `afterBlockId` and `position` is `400`.
- Markdown that produces no blocks is `400 markdown produced no blocks`.
- One request inserts at most 500 blocks, counting paragraphs inside table cells. More is `400`.
- An unknown `afterBlockId` is `404`.

### Delete a block

`DELETE /content/blocks/<blockId>`

Removes one top-level block and returns `{ "id": "<blockId>", "deleted": true }`. An unknown block is `404`. The body's only block cannot be deleted: `409`.

### Replace text

`POST /content/replace-text`

Finds and replaces plain text in a doc or a note. Formatting around the match is kept.

| Field | Type | Required | Description |
|---|---|---|---|
| `find` | string | Yes | Text to find, 1 to 10,000 characters. Case-sensitive |
| `replace` | string | Yes | Replacement, up to 100,000 characters. May be empty |
| `all` | boolean | No | Replace every match. Default: the first match only |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"find": "Friday", "replace": "Monday", "all": true}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/content/replace-text"
```

This returns the number of replacements, such as `{ "replacements": 2 }`.

- In a doc, a match lies inside one block, a table cell included. Text that spans two blocks, and text in the header or footer, is not matched.
- No match answers `200` with `{ "replacements": 0 }`.
- More than 1,000 matches is `400`, and nothing changes.

### Append to a note

`POST /content/append`

Adds Markdown to the end of a `note` and returns the note's new length, such as `{ "length": 1824 }`.

| Field | Type | Required | Description |
|---|---|---|---|
| `markdown` | string | Yes | 1 to 200,000 characters |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"markdown": "\n## 2026-12-14\n\n- Deployed 0.7.0\n"}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/content/append"
```

The text is added as you send it, so start it with a line break when the note does not end with one.

## Form fields

A document made from a `fillable` template is a form with named fields. These endpoints list the fields and write answers into them; the form's own text and layout stay as they are. Any other doc is `404` with the code `NO_FIELD_LIST`.

### List fields

`GET /fields`

Returns `{ "source": { "name", "revised", "url" }, "fields": [ ... ], "problems": [ ... ] }`. Each field has `id`, `label`, `type`, and its current `value`, and where they apply `group`, `help`, `required`, and `options`. A field with `personOnly` is for the person to write by hand or in the editor. `atLeastOne`, when present, lists groups of field IDs that need an answer to one of their fields, such as phone or mobile. `problems` lists fields whose place in the form was changed.

### Fill fields

`POST /fields/fill`

| Field | Type | Required | Description |
|---|---|---|---|
| `values` | object | Yes | Answers by field ID: a string for text, digits, and a date (`YYYY-MM-DD`); an option, or a list of options, for a choice; a list of objects keyed by column for rows |
| `clear` | string[] | No | Field IDs to set back to blank |
| `overwrite` | boolean | No | Replace answers already in the form. Default: `false` |
| `allowOverflow` | boolean | No | Write an answer that does not fit its box; the form may grow. Default: `false` |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"values": {"applicant_name": "Kim Minji", "request_date": "2026-12-31"}}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/fields/fill"
```

Returns `{ "filled", "shrunk", "missingRequired", "personOnly", "pages" }`: the fields written, those set in smaller type to fit, the required fields still blank, the fields left to the person, and the page count. `missingOneOf`, when present, lists the groups of `atLeastOne` that still have no answer. An answer that repeats the form's own text can make its line unreadable; `problems` then lists the fields that can no longer be read back.

A fill writes every answer or none. A refusal lists each field in `errors`, as `{ "field", "code", "message" }`:

- `409` when the form already holds an answer (`ALREADY_FILLED`), its text was changed (`FIELD_BROKEN`), or somebody edited the line during the fill (`CHANGED_MEANWHILE`).
- `422` when an answer is not valid for its field, such as `BAD_VALUE`, `UNKNOWN_OPTION`, `OVERFLOW`, or `PERSON_ONLY`.

Each user can send up to 20 fills a minute.

## Slides

These edit one slide at a time on a `slides` document. Other people's edits to other slides are kept. On another document type they return `400 Slide operations are only available on slides documents; ...`.

Adding, duplicating, moving, and deleting a slide each return `{ "id", "index", "slideCount" }`: the slide's ID, its 1-based position, and the number of slides in the deck.

### List layouts

`GET /layouts`

Returns `{ "layouts": [{ "id", "name", "masterId", "placeholders" }], "slideWidth", "slideHeight" }`. `placeholders` lists the placeholder types in order, such as `["title", "body"]`. A deck that stores its own layouts, such as one imported from PowerPoint, lists those; otherwise you get the built-in layouts.

`slideWidth` and `slideHeight` are the slide size that element positions use. The width is always 1920. The height is 1080 for a 16:9 deck and 1440 for a 4:3 one.

### Add a slide

`POST /slides`

| Field | Type | Description |
|---|---|---|
| `layoutId` | string | Layout from [List layouts](#list-layouts). Default `blank` |
| `index` | integer | 1-based position. Omit it to add at the end |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"layoutId": "title-body", "index": 2}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/slides"
```

This adds a slide with a title and body in second position. A deck imported from PowerPoint has its own layout IDs, so check `GET /layouts` first.

### Duplicate a slide

`POST /slides/<slideId>/duplicate`

Copies the slide and puts the copy right after it.

### Move a slide

`POST /slides/<slideId>/move` with `{ "index": 1 }`

Moves the slide to a 1-based position. A position past the end moves it to the end.

### Delete a slide

`DELETE /slides/<slideId>`

Deletes the slide. `index` is absent from the response. The last slide cannot be deleted: `409`. Delete the document instead.

An unknown slide is `404 Slide not found`.

### List a slide's elements

`GET /slides/<slideId>/elements`

Returns `{ "elements": [ ... ] }`, one entry per element on the slide, from back to front. The children of a group follow the group.

```json
{
  "elements": [
    { "id": "el-title", "kind": "text", "text": "Q4 review", "x": 120, "y": 80, "width": 1680, "height": 160, "placeholder": "title" },
    { "id": "el-chart", "kind": "image", "x": 120, "y": 300, "width": 800, "height": 600 }
  ]
}
```

| Field | Description |
|---|---|
| `id` | Element ID |
| `kind` | `text`, `shape`, `image`, `table`, `group`, and so on |
| `text` | Plain text, one line per paragraph. Only on elements that hold text |
| `x`, `y`, `width`, `height` | Position and size on the slide |
| `placeholder` | The layout slot the element fills, such as `title` or `body` |
| `parentId` | The group a nested element belongs to. Its position is relative to that group |

Get slide IDs from [`GET /content`](#read-content).

### Set an element's text

`PATCH /slides/<slideId>/elements/<elementId>` with `{ "text": "..." }`

Replaces the text of one text box or shape. Each line becomes a paragraph styled like the element's current first line, so a title keeps its font, size, and color. Nothing else on the slide changes.

```bash
curl -s -X PATCH \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"text": "Q4 review\nRevenue up 12%"}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/slides/$SLIDE/elements/el-title"
```

This returns the element's updated summary, in the same shape as the list.

- `text` is required and at most 100,000 characters.
- An element that holds no text, such as an image, table, or connector, is `400`.
- An unknown element is `404 Element not found`.

### Add an element

`POST /slides/<slideId>/elements`

Adds a text box, shape, or image on top of the slide's other elements.

| Field | Type | Description |
|---|---|---|
| `type` | string | `text`, `shape`, or `image`. Required |
| `x`, `y`, `width`, `height` | number | Position and size in slide units, from [List layouts](#list-layouts). Required |
| `text` | string | The text, one paragraph per line. Required for `text`; a label for `shape` |
| `fontSize` | number | Points, 1 to 400 |
| `bold` | boolean | Bold text |
| `color` | string | Text color, `#RRGGBB` |
| `align` | string | `left`, `center`, or `right` |
| `shape` | string | Shape kind, such as `rect`, `roundRect`, `ellipse`, `rightArrow`, or `star5`. Default `rect` |
| `fill` | string | Shape fill, `#RRGGBB` |
| `imageId` | string | A workspace image, from [Upload an image](https://wafflebase.io/docs/developers/api/documents-and-folders.md#upload-an-image) |
| `src` | string | An `https` image URL |
| `alt` | string | Image description, up to 1,000 characters |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"type": "text", "x": 120, "y": 900, "width": 1680, "height": 100, "text": "Source: finance team", "fontSize": 20}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/slides/$SLIDE/elements"
```

This adds a caption near the bottom of a 16:9 slide and returns the new element's summary, in the same shape as the list. Without `color` or `fill`, the element uses the deck's theme colors.

- An image needs exactly one of `imageId` or `src`. A `src` that is not `https` is `400`.
- An image from `src` loads from that site in each viewer's browser.
- An unknown slide is `404 Slide not found`.

### Set speaker notes

`PUT /slides/<slideId>/notes` with `{ "text": "..." }`

Replaces the slide's speaker notes. Each line becomes a paragraph, and empty text clears the notes. Returns `{ "id", "notes" }` with the notes as plain text. `text` is at most 100,000 characters.

### Check a deck for layout problems

`GET /lint`

Returns `{ "findings": [ ... ] }`: text that overflows its box, elements off the slide or overlapping, low contrast, text that is too small, and crowded edges. The checks estimate text size without rendering, so treat findings as suggestions.

| Query | Description |
|---|---|
| `slide` | Only this slide, 1-based |
| `rules` | A comma-separated subset: `overflow`, `out-of-bounds`, `overlap`, `contrast`, `min-font`, `edge-margin`, `token-wrap`, `empty-region`, `inset-inconsistent`, `vertical-budget`, `fake-table` |

Each finding has `rule`, `severity` (`error`, `warning`, or `info`), `slideId`, `slide` (1-based), `message`, and, when it is about one element, `elementId` and the first 40 characters of its `text`. A `slide` past the end of the deck is `404`.

## Comments

Comment threads work on `sheet`, `doc`, and `pdf` documents. Another type is `400 Comments are available on sheet / doc / pdf documents; ...`.

The caller is the comment's author. A comment can mention a workspace member with `@[username](userId)`, which notifies them. A reply notifies the thread's earlier participants, and resolving a thread notifies its participants, the same as in the editor.

A thread looks like this:

```json
{
  "id": "6d0b9c1e-4f2a-4b8e-9a37-2c5e1f8d7a90",
  "anchor": { "kind": "sheet-cell", "tabId": "tab-1", "rowId": "r3", "colId": "c2", "ref": "B3" },
  "comments": [
    {
      "id": "b8e4a2f0-1c3d-4e5f-8a9b-0c1d2e3f4a5b",
      "body": "Is this number final?",
      "author": { "userId": "12", "username": "alice" },
      "createdAt": 1762075200000
    }
  ],
  "resolved": false,
  "createdAt": 1762075200000
}
```

`anchor` says where the thread is:

| `kind` | Document | Where |
|---|---|---|
| `sheet-cell` | Sheet | A cell. `ref` is its current address; the thread follows the cell when rows or columns move. `ref` is `null` once the row or column is deleted |
| `pdf-region` | PDF | `pageIndex` (0-based) and `rect` `{ x, y, w, h }`, each 0 to 1 relative to the page |
| `pdf-text` | PDF | Selected text |
| `docs-range` | Doc | Text selected in the editor |

### List threads

`GET /comments`

Returns `{ "threads": [ ... ] }`, oldest first. For a sheet, threads from every tab are included, tab by tab in tab order. For a presentation, each thread also has `slide`, the slide's number from 1 (`null` once it is deleted), and `orphaned`.

### Start a thread

`POST /comments`

| Field | Document | Description |
|---|---|---|
| `body` | All | The comment text. Required, not blank |
| `tabId`, `ref` | Sheet | The tab and cell, such as `tab-1` and `B3` |
| `slideId` | Presentation | The slide to comment on |
| `elementId`, `x`, `y` | Presentation | Optional. An object of that slide for the thread to follow, a point in slide pixels, or both |
| `pageIndex`, `rect` | PDF | 0-based page and a region `{ x, y, w, h }` with each value 0 to 1 |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $WFB_KEY" -H "Content-Type: application/json" \
  -d '{"tabId": "tab-1", "ref": "B3", "body": "Is this number final? @[bob](14)"}' \
  "$WFB_API/workspaces/$WS/documents/$DOC/comments"
```

This comments on cell `B3` and notifies Bob. Returns the new thread.

- On a `doc`, starting a thread is refused with `400`: a doc comment must be attached to text selected in the editor. You can list, reply to, resolve, and delete doc threads.
- On a sheet, the cell must be inside the part of the grid the sheet already stores. A cell beyond the last stored row or column is `400`; write a value in that row and column first.

### Reply to a thread

`POST /comments/<threadId>/replies` with `{ "body": "Yes, confirmed." }`

Returns `{ "threadId", "comment" }`.

### Resolve or reopen a thread

`PATCH /comments/<threadId>` with `{ "resolved": true }`

Send `false` to reopen. Returns the thread.

### Edit a comment

`PATCH /comments/<threadId>/comments/<commentId>` with `{ "body": "..." }`

Only the comment's author can edit it; anyone else gets `403 Only the author of a comment can edit or delete it.` Editing does not notify anyone. Returns `{ "threadId", "comment" }`.

### Delete a comment or a thread

`DELETE /comments/<threadId>/comments/<commentId>` deletes one comment. Deleting a thread's first comment deletes the whole thread. Returns `{ "id", "threadId", "deleted" }`, where `deleted` is `comment` or `thread`.

`DELETE /comments/<threadId>` deletes the thread and returns `{ "id", "deleted": "thread" }`.

Only the author of the comment, or of the thread's first comment, can delete. An unknown thread or comment is `404`.

## Related

- [Comments](https://wafflebase.io/docs/collaborate/comments.md) for how threads look in the editors.
- [Version history](https://wafflebase.io/docs/collaborate/version-history.md) to restore a document after a bad `PUT`.
- [Boards](https://wafflebase.io/docs/developers/api/board.md) to add stickies and sections without replacing a board.
- [Revisions](https://wafflebase.io/docs/developers/api/documents-and-folders.md#revisions) to snapshot a document before a large edit.
- [`wafflebase slides`](https://wafflebase.io/docs/developers/cli/slides-and-board.md) to build and check a deck from the terminal.
