---
title: docs-fillable-forms
target-version: 0.7.5
---

# Fillable Forms for Agents

## Summary

Korean public forms (법령 별지 서식) are Word-processor documents: tables with
empty cells, `[  ]` boxes and "년  월  일" blanks. We want a person working in an
agent such as Muse or Claude to say "fill in this form for me", review the
result, and get a PDF they can sign and submit.

The import and PDF export are good enough for that today. What is missing is a
way to say *where the answers go*. An agent has only `docs_replace_text`, which
needs text to find, so it cannot reach an empty cell, and guessing a place by
its label can change what a contract says.

This document decides three things:

1. A **field list**: the answers a form takes, and the exact blank each one
   goes into.
2. **Where it is stored**: a column on `Document`, beside the content, not in it;
   and the forms themselves as packages in object storage, not in the code.
3. **Three MCP tools**: `docs_list_fields`, `docs_fill_fields`,
   `docs_export_pdf`.

This is not the `form` document type ([forms.md](../forms/forms.md)), which
collects answers from many respondents. Here one person fills in one document.
Code and tools therefore say *fields*, never *form*.

### Goals

- An agent fills every blank the applicant is meant to fill, by field id.
- A wrong place, a missing answer or an overflowing one is reported. It is
  never written silently.
- The form's own text, and its page count, do not change.
- The result is a PDF from the server, with no editor open.
- Nothing personal is stored outside the document itself.

### Non-Goals

- Submitting to an agency, signing, or stamping. The person does that.
- Recognizing fields in any uploaded document. A person checks every field
  list before it ships.
- A field-authoring UI. It can come later on the same data.
- Which forms to offer, and which readers see them. The gallery's own design
  covers language ([template-catalog-scaling.md](../template-catalog-scaling.md) §1).
- PDF export of slides, sheets or notes through MCP.

## What the trial showed

Four statutory forms were filled by a throwaway script on 2026-12-31, with
made-up data, and exported.

| Form | What it tests | Answers | Pages |
|---|---|---|---|
| 정보공개 청구서 | labels above blanks, check boxes | 13 | 1 → 1 |
| 자동차양도증명서 | a blank after contract clauses | 19 | 1 → 1 |
| 주택 임대차 계약 신고서 | several blanks in one line | 21 | 2 → 2 |
| 세금계산서 | one digit per cell, repeating rows, two copies | 22 | 1 → 1 |

For the last three, text outside the filled lines did not move, and the CLI's
Node exporter placed words within about 1 px of the browser's. An export took
0.7–1.5 s, including downloading the fonts. The server path was measured later;
see [Measured cost](#measured-cost).

Six findings shape the design:

- **A label is not an address.** "특약사항" also occurs in clause 7. The first
  run put the special terms at the end of that clause and reported success.
- **Correct answers overflow.** Two forms grew to a second page because a name
  or an amount wrapped in a narrow cell. Shrinking only those values fixed it.
- **Gray does not mean "do not write".** Some forms shade the cells the office
  fills in; 세금계산서 shades the amounts the applicant writes. Field lists
  cannot be derived from color.
- **One line can hold the same words twice.** A lease period is
  "년 월 일 ∼ 년 월 일". Text before and after a blank does not identify it; the
  whole line does.
- **One answer can have several places**, as in the two copies of 세금계산서.
- **Blank paragraphs carry formatting of their own.** One was right-aligned, so
  the name landed at the far edge. That is fixed in the template, not at fill
  time.

## Proposal Details

### 1. Field list

A field list has *lines*, which say where the blanks are, and *fields*, which
say what an answer means. The types live in
`packages/docs/src/model/fields.ts` and are exported from the node entry.

```ts
interface FieldList {
  version: 1;
  source: {
    name: string;        // "정보공개 청구서"
    law: string;         // "공공기관의 정보공개에 관한 법률 시행규칙 별지 제1호의2서식"
    revised: string;     // "2024-09-13", printed on the form; one that
                         // prints none has its rule's date
    url: string;         // where the official file is
    checkedAt: string;   // when a person last compared the two
  };
  pages: number;         // page count of the blank form
  lines: Record<string, Line>;   // key: line name, used by slots
  fields: Field[];
  atLeastOne?: string[][];       // ids; each group needs one answer
}

/** One paragraph, as fixed text and blanks in turn. */
interface Line {
  block: string;                       // block id, table cells included
  parts: Array<string | { gap: string }>;  // gap = what the blank form has there
  fontSize: number;                    // pt, for the values
}

interface Slot { line: string; gap: number }   // the n-th gap of a line
```

Joining a line's parts gives exactly the paragraph of the blank form. For
example, the building line of the lease form:

```json
{ "block": "block-…-204",
  "parts": ["건물명(", { "gap": "          " }, ")", { "gap": "     " }, "동",
            { "gap": "     " }, "층", { "gap": "     " }, "호"],
  "fontSize": 10 }
```

An empty cell is a line with one gap and no fixed text. A gap may also hold
text to be replaced, such as "(접수 기관의 장)" before "귀하".

#### Why whole lines

- **It works for every blank tried.** Nearest-text anchors failed for 5 of the
  47 slots of the lease form, all in lines that repeat a word. All 47 can be
  told apart as lines.
- **It reads values back.** The text between two fixed parts is the current
  answer, so no second copy of the answers is stored.
- **It proves the form is intact.** If the fixed parts are no longer there in
  order, someone changed the form's text, and the tools say so.
- **It clears exactly.** Emptying a field writes the gap's original text back.

A value can contain fixed text: "가나(주)" in the building line adds a second
")". The reader matches the fixed parts from the left and again from the right.
If the two disagree, the value is reported as unreadable and is not
overwritten; a person can still edit it. Guessing is what this format exists to
avoid.

#### Fields

```ts
interface FieldBase {
  id: string;            // "applicant_name"; unique, stable across revisions
  label: string;         // "성명", as the form says it
  group?: string;        // "청구인"
  help?: string;         // from the form's own instructions
  required?: boolean;
  personOnly?: boolean;  // see "Person-only fields"
}

type Field = FieldBase & (
  | { type: 'text';   slots: Slot[]; multiline?: boolean; pattern?: string }
  | { type: 'date';   slots: { y: Slot; m: Slot; d: Slot }[] }
  | { type: 'choice'; multiple?: boolean; mark: 'check' | 'strike-others'; symbol?: string;
      options: { value: string; slots: Slot[] }[] }
  | { type: 'digits'; slots: Slot[][]; align: 'left' | 'right'; exact?: boolean }
  | { type: 'rows';   columns: { id: string; label: string }[];
      rows: Record<string, Slot[]>[] }
);
```

- `slots` is always a list of *copies*: every entry gets the same answer.
- `atLeastOne` is for "phone or mobile": `[["phone", "mobile"]]`. A group has
  two or more fields, none of them `required` or `personOnly`. The version stays
  1, so lists without the key work on every server. One from before it refuses a
  list that has it (`unknown key`), so deploy the server before such a form.
- `choice` with `check` writes `√`, or the list's `symbol` where the form asks
  for another sign, into the option's gap. `strike-others`
  strikes through the options not chosen ("영수 / 청구"); its slots point at the
  option's own words, and the answer is read back from the strikethrough.
- `digits` puts one character in each cell. `exact` is for numbers of fixed
  length, `align: 'right'` for amounts.
- `rows` has as many rows as the form prints. More rows than that is an error;
  the form's own "별지" practice is for the person to decide.
- A line break in a `multiline` value stays inside the paragraph, so no
  paragraph is added and the line keeps its id.

#### Address by block id, not by row and column

The trial used row and column numbers. Block ids are better: they survive a row
inserted above, the server copy keeps them (`buildBlockNode` writes `block.id`,
and "Use template" goes through it), and they were unique in all four forms.

Replacing the whole content (`PUT …/content`, CLI `--replace`) can assign new
ids. The lines are then not found, and the tools report the list as broken.
They do not search for a likely match.

### 2. Where the list is stored

**Decided 2026-12-31: `Document.fieldList Json?` in Postgres.** This is the choice that is
hard to reverse, because every copy a user makes carries it.

| Option | Verdict |
|---|---|
| **Column on `Document`** | **Chosen.** A template is a `Document` too, so one place serves the template and every copy of it. Editing the text cannot damage it. |
| Column on `TemplateListing`, looked up from the copy | Rejected. The copy would depend on a listing that can be revised, taken down or unpublished, and a form revision would move the blanks under documents already in use. |
| In the Yorkie root, beside `content` | Rejected. Any editor could overwrite it, and restoring an old revision would restore an old list. It would travel with a copy only after the same change to the copy code. |
| Attributes on the blocks | Rejected. A client that does not know the attributes drops them when it rewrites the document, splitting a paragraph can duplicate them, and rows and copies do not fit on one block. |
| Only in the repository, by slug | Rejected. A copy does not record its slug, and self-hosted deployments could not add forms. |

Consequences:

- The list never contains an answer. Answers are in the document, under the
  document's own access rules, history and deletion.
- `DocumentCopyService.copy` copies the column with the content. A plain "Make
  a copy" gets it too.
- **Only the template commands write it** (`sync:templates`, `seed:templates`).
  No HTTP route or MCP tool does. A changed
  list on a public template could redirect an answer, so it must pass the same
  review as the text. User-made field lists need that review designed first.
- The gallery needs to say which templates are fillable: `list_templates` and
  `create_from_template` return `fillable: boolean`, and `list_templates` takes
  `locale`. The web gallery's `GET /templates` has that filter; the v1 route
  does not yet.

#### Where the forms are kept

**Decided 2026-12-31: forms are data in object storage; the repository holds
their format, checks and tools.** The number of forms may reach hundreds of
thousands. At the size of the first ten (about 77 KB each) that is over 20 GB,
which neither this repository nor another one can hold usefully.

```
form-templates/packages/<sha256>.json   # one form, whole; never changed
form-templates/current/<slug>.json      # { "sha256": … }, the one in use
```

- A **package** (`seed/forms/form-package.ts`) is one form: card, provenance,
  field list, content, and a made-up answer for every open field. Its name is
  the hash of its bytes, so every revision stays, and a push that stops halfway
  changes nothing.
- They are in the uploaded-files bucket under its prefix (`FILE_STORAGE_*`). No
  HTTP route takes such a key.
- `template:dump`, `seed:templates` and `sync:templates` read the packages
  after the templates in the code. A copy a user makes never needs them.
- **Checks.** `packageProblems` runs before a form is stored and again before
  it is published: the content is valid, every line equals its paragraph, every
  gap is used by one field, identity and account numbers are `personOnly`, the
  licence is allowed, card, list, record and page name one revision, and the
  sample answers fill the form without changing its page count. A form that
  fails is reported and left as it was; the others go on.
- **Trust.** No pull request shows a stored form. Write access to the bucket is
  therefore the right to change what the next `sync:templates` publishes.
- CI has no real form, so a change to layout can break one unnoticed until
  `forms:push --check` or `sync:templates` runs on it.

This moves the data only. Publishing still makes a document and a thumbnail per
form, one at a time, and search is a substring match, so it suits hundreds of
forms. See Open questions for the rest.

#### Writing a form

A person edits a directory of five small files outside the repository
([catalog README](../../../packages/backend/src/template/seed/catalog/README.md),
"Official forms").

- **Authoring.** `pnpm backend catalog:fields <dir>/<slug>` drafts a list from tables,
  boxes and date blanks, then draws each field's id onto a page image. A person
  compares the image with the official PDF, renames, removes the office's own
  cells, and fixes the formatting of blank paragraphs.
- **Blanks.** A Hangul form places words with runs of spaces, which an answer
  pushes along. `catalog:import-form` therefore runs `prepareForm`
  (`packages/docs/src/fields/prepare-form.ts`) on the import: what stands behind
  a blank gets a tab stop where it is printed now ("년 월 일", "(서명 또는 인)"),
  a blank gets ordinary letter spacing and line height, and a label that fills
  its cell gets a line for the answer under it where the row has the height. It
  measures the result: an edit that moves a printed word by more than 1 px or
  changes a row's height is dropped, and so is everything when the page count
  changes. What it is not sure of stays for a person: lines that wrap,
  underlined blanks, tick boxes, and a signature line that needs cells joined.
  `breakLatin` stays too: a fill keeps numbers and Latin words whole by itself.
  The user's own imports do not go through it; a document keeps its own text.

#### When a form is revised

`revised` is part of the list because both change together. A revision is a new
package, with its own content and field list, under the same slug. Copies already
made keep theirs, and `docs_list_fields` always returns `revised`, so
the agent can tell the person which version they have. Noticing a revision is
manual at first (Open questions).

### 3. MCP tools

Each tool is an adapter over a `/api/v1` route, like the rest of the catalog
([remote-mcp.md](../remote-mcp.md)).

| Tool | Route | Class |
|---|---|---|
| `docs_list_fields` | `GET documents/:id/fields` | Read |
| `docs_fill_fields` | `POST documents/:id/fields/fill` | Write, `overwrites: true` |
| `docs_export_pdf` | `POST documents/:id/exports/pdf` | Write |

The usual order is `list_templates` → `create_from_template` →
`docs_list_fields` → ask the person → `docs_fill_fields` → the person reviews →
`docs_export_pdf`. A `guide` topic `fields` teaches it.

#### `docs_list_fields { document_id }`

```json
{ "source": { "name": "정보공개 청구서", "revised": "2024-09-13", "url": "…" },
  "fields": [
    { "id": "applicant_name", "label": "성명", "group": "청구인",
      "type": "text", "required": true, "value": null },
    { "id": "disclosure", "label": "공개 방법", "type": "choice", "multiple": true,
      "options": ["열람ㆍ시청", "사본ㆍ출력물", "전자파일"], "value": ["전자파일"] },
    { "id": "rrn", "label": "주민등록번호", "type": "text",
      "personOnly": true, "filled": false }
  ],
  "problems": [] }
```

- `value` is read from the live document, so it includes what people typed.
- A person-only field returns `filled` and never its value.
- `problems` lists fields whose line is missing, changed or unreadable.
- `atLeastOne` is returned where the list has it.
- Slots, lines and block ids are not returned; an agent has no use for them.
- A document without a list answers 404 `NO_FIELD_LIST`. The tool then says to
  use the ordinary editing tools.

#### `docs_fill_fields { document_id, values, clear?, overwrite?, allow_overflow? }`

```json
{ "values": { "applicant_name": "홍길동",
              "disclosure": ["전자파일"],
              "date": "2026-12-31",
              "items": [{ "name": "책상", "qty": "2" }] } }
```

The call is **all or nothing**. The server checks every value and computes the
layout first, then writes once, so a half-filled form never exists.

Errors, with nothing written:

| Code | Meaning |
|---|---|
| `UNKNOWN_FIELD`, `UNKNOWN_OPTION`, `BAD_VALUE` | Names the field and what it accepts |
| `TOO_MANY_ROWS`, `WRONG_LENGTH` | Says how many the form has |
| `PERSON_ONLY` | The person must write this one |
| `ALREADY_FILLED` | The field has a different value; pass `overwrite` to replace it |
| `FIELD_BROKEN` | The form's text around the blank changed |
| `OVERFLOW` | Names the field and how far it runs over |
| `CHANGED_MEANWHILE` | Someone edited one of these lines; read and try again |

`ALREADY_FILLED` protects what a person typed after the agent's first pass.
Sending the same value again is not an error.

A success returns `{ filled, shrunk, missingRequired, personOnly, pages }`.
`missingRequired` is information, not an error, because people answer over
several turns. So is `missingOneOf`, the groups of `atLeastOne` with no answer;
it is left out when there is none, here and in the export's result.

**Fitting.** A value that makes its row taller is set smaller in steps, to no
less than 60 % and 6 pt. If it still does not fit, that is `OVERFLOW`;
`allow_overflow` writes it at full size. Only the value's own run is resized.
Spaces are taken from the gap to make room, so the fixed text keeps its place.
The baseline is the same document with its listed fields emptied, so edits
elsewhere do not count as overflow.

A row counts wherever its table is: a table inside a cell is held to its own
row heights, also where the row around it has room. Before, such a value was
neither set smaller nor refused, and pushed down what follows in the cell.
Inner tables are settled before the rows that hold them.

**Whole numbers and words.** A number, amount, date, phone number, address of
mail or web, or Latin word of an answer is not cut at the end of a line:
"120,000,00 / 0" reads as another amount, and imported paragraphs may break
between any two letters (`breakLatin`). `answer-words.ts` finds these words.
Only a paragraph where one is cut is changed, by the first of these that helps:

1. Its lines end only between words (`BlockStyle.keepWords`), so the word goes
   to the next line if the cell has one. The paragraph stays that way for later
   answers.
2. The value is set smaller, within the limits above.
3. At the smallest size its letters are set narrower (`charScale`), to 70 % of
   the form's own width. A later answer in that blank is as wide as the form's.
   The layout may have set a Latin word narrower already, for a face with
   narrower letters than ours (`withHangulWidth`). `FillLine.scales` tells by how
   much, and both together stay within the 70 %.
4. It is refused as `OVERFLOW`, which names the reason. `allow_overflow` writes
   it as it was, cut.

A line may end after `~` and at a hyphen between letters. A word over 40
characters may be cut, since few blanks hold one. A number of 13 digits or more
with hyphens, such as that of a property (`0000-0000-000000`), is easier to read
on two lines than very small: it is set smaller down to 7.5 pt, then ends a line
behind a hyphen at the form's size, and gets smaller than 7.5 pt only if it has
no second line. Phone numbers are shorter and stay whole. A date or phone number written
with spaces is kept on one line at 85 % of the size or more, and never refused
for it. Short answers of one line that fit alone but not together are all set
smaller.

**The form's own words.** Those beside a blank should stay where they are:
"신청인 [blank] (서명 또는 인)". The spaces a value takes from its gap are first
estimated, then `keepPlaces` measures the line and corrects them, so that the
words behind the gap stand where they did in the blank form. What a wide value
takes too much is made up for in the next gap of the line. The correction is kept
only if a word had moved by more than 4 px, the words of the paragraph end up
nearer their places together, and no line, row or page is added.

If a value would push the words behind it to another line, it is set smaller: to
any size for a place to sign or seal, to 85 % for other words. If that does not
bring them back, the value stays as it was.

Not solved, because there is no space to take or its width is not known:

- A right-aligned or centred line that ends with its blank ("신청인 [blank]").
  Spaces at the end of a line do not count for its alignment, so the label moves
  by the width of the value. A form should align such a line to the left.
- A blank of no or too few spaces with no other gap behind it.
- Gaps of tabs, and justified paragraphs of several lines.

**Writing.** `fillDocsFields` joins `docs-tree-edit.ts` and uses the same
`editByPath` edits as `replaceDocsText`, touching only the gaps. Inside the
update it checks that each line still reads as it did when the layout was
computed; if not, it answers `CHANGED_MEANWHILE`. It has to write the same as
`applyFillEdits`, which the layout was measured on, `keepWords` included.

#### `docs_export_pdf { document_id }`

Works for any `doc` document, with or without a field list.

```json
{ "url": "https://api.example.com/exports/pdf/9f…", "expiresAt": "…",
  "pages": 1, "expectedPages": 1,
  "missingRequired": [], "personOnly": ["rrn", "signature"], "problems": [] }
```

The tool does not refuse an incomplete form, since many are finished by hand.
It returns what is missing and tells the agent to pass that on. For a document
without a field list `expectedPages` is null.

**The link.** Agents run where the person may not be signed in, and base64 in a
tool result is of no use to a chat client. So the answer is a link:

- A random 256-bit token. Only its SHA-256 is stored, in
  `PdfExportLink { tokenHash, documentId, userId, expiresAt, usesLeft }`.
- It works for 15 minutes and 5 downloads. A chat client's link preview can use
  one, so a single use would be too few.
- **The PDF is not stored.** The link renders the document when it is opened.
  Each open checks again that the user may read the document and that it is not
  in the trash. No copy of someone's address is left in a bucket.
- Responses carry `Cache-Control: no-store`, `Referrer-Policy: no-referrer`,
  `X-Robots-Tag: noindex` and `Content-Disposition: attachment`. The token is
  redacted from request logs, as `log-safe-url.ts` does for auth paths.
- The tool is in the Write class because it creates a link that works without
  signing in. Making one is in the [audit log](../audit-log.md) as
  `pdf_link.created`, for the same reason.
- Whatever is wrong with a link, the answer is the same 404. Behind a working
  link, a busy renderer answers 503 and gives the use back, and a PDF that fails
  answers 500 and costs the use. `HEAD` neither renders nor uses one up.
- A review account may make one, though it may not make a share link: a share
  link would outlive the account, and this one stops with it.

Rendering on open means an edit made in between is in the PDF. The tool result
says so. A stored file would be exact, but would need a second deletion
guarantee for personal data.

### 4. PDF on the server

[docs-pdf-export.md](docs-pdf-export.md) lists server-side PDF generation as a
non-goal. This design lifts that for the two paths above; the browser export is
unchanged.

- **One implementation.** `exportPdf` and `FontkitMeasurer` move from the CLI to
  `@wafflebase/docs/node`, and the CLI and backend both use them. Fitting must
  use the same measurer as the export, or a value that "fits" can still wrap.
  The preview's estimated widths are not enough.
- **Fonts are in the image.** `PdfFonts` downloads Noto KR from jsDelivr. A
  server must not depend on that per request, or tell a CDN when someone
  exports, so the build adds the files, pinned by checksum, and passes them as
  `sources`. A character none of them has is reported in `problems`. The build
  downloads the four Noto KR files (`scripts/bundle-pdf-fonts.cjs`); the symbol
  fonts are the npm packages the preview already uses. Simplified Chinese has no
  file yet, so characters only that font has are reported. A server without the
  files answers 503 `PDF_FONTS_MISSING`, to a fill as well.
- **Off the event loop.** Layout, subsetting and PDF writing are CPU work in
  JavaScript. They run in a worker thread: one job at a time per process, up to
  8 waiting, then 503 with a retry hint. A job is killed after 20 s. The thread
  has a 512 MB heap, starts with the first job and stops after a minute idle.
  See [Measured cost](#measured-cost).
- **Images** are read from our own storage only, before the job, since the thread
  has no network. An external URL is left out and reported, so the server never
  fetches an address from a document. So is an image that is not PNG or JPEG,
  which only a browser can convert, and those past 50 images, 32 MB or 100
  megapixels together.

### 5. Filling in the editor

A person fills in the form in a side panel of the docs editor: the fields by
group, each with an input of its kind, and what is still missing. Going to a
field marks its blank in the page. The button is in the header only when the
document has a field list (`GET documents/:id/field-list`, for whoever may read
the document, a share link included). A viewer gets the list without inputs.

- **In the browser, not over the API.** `person-fill.ts` runs the same plan as
  the fill tool on the editor's own document, measured with the editor's own
  text, and writes the edits to its store: one undo step, merged with what
  others type, and nothing sent but the change to the document. It is loaded
  when the panel opens.
- **An answer that is already there is shown, and can be changed there.** One
  that came in while the person was typing is not replaced until they say so.
- **Person-only fields are open here, and only here.** They go through
  `planPersonFill`, which the Node entry does not export; `planFill` has no
  option for it. A viewer's list says only whether they are filled.
- **No preview picture.** A form is not photographed again for the documents
  list while it is edited: an identity number can be read at 800 px. It keeps
  the picture it was copied with. Pictures are taken only of a document known
  to be no form: not while the list is loading, nor when it could not be read or
  is not valid (the endpoint answers 500). A server without the route
  (`Cannot GET`) is the exception, or a page newer than its server would stop
  every preview. Publishing a form as a template still takes a picture: the
  publisher gives its text to the same people.
- **An answer that is refused keeps the focus,** with the reason under it, so
  that `Enter` does not leave it behind unseen.
- **Two answers to one blank at the same moment** merge as text, and can run
  together. Typing the answer again mends it.

### Measured cost

The ten catalogue forms through `/mcp` on a developer Mac (built server, local
Postgres and Yorkie), not on the production image:

| Step | Ten forms | Largest (주택 임대차 계약 신고서, 39 fields) |
|---|---|---|
| `docs_list_fields` | 44–169 ms | 169 ms |
| `docs_fill_fields` | 128–496 ms | 496 ms |
| `docs_export_pdf` | 133–459 ms | 459 ms |
| Opening the link | 115–433 ms | 433 ms |

A fill reads the tree once. Reading it again for each write took 4.1 s of
blocked event loop on the largest form, against 26 ms now.

Resident memory of the process went from 303 MB at start to 580 MB with the
first export and 843 MB after 16 in a row, then to 369 MB once the thread had
stopped. A container limit should leave about 700 MB for it.

### Person-only fields

Resident registration numbers (주민등록번호), foreigner registration and passport
numbers, account and card numbers, and signatures are `personOnly`. The fill
tool refuses them even when the person asks, because the value would pass
through the agent's provider. The person writes them in the editor
([§5](#5-filling-in-the-editor)), or by hand
on the printed PDF, which the tool text recommends.

This holds for the fill tool only. `docs_replace_text` and
`docs_insert_markdown` can still write anything anywhere in a form, as in any
document; the guide tells the agent not to.

The server also refuses a value in any other field that reads as a resident
registration number: six digits that are a date, then seven starting with 1–8.
Corporate registration numbers have the same 6-7 shape, so a field that takes
them is marked for it and skips this check.

A signature often has no blank of its own ("(서명 또는 인)" is fixed text). Such
a field has no slots: it is listed so the agent can remind the person, and
`filled` is null.

### Privacy

- Error messages and logs name fields, never values. The fill route's body is
  excluded from request logging and error reports.
- The tools add no store of answers. Deleting the document deletes them, apart
  from its revisions, which follow the existing rules.
- What the agent's provider keeps is outside our control. The guide topic tells
  the agent to ask only for the fields the form needs.

### Risks and Mitigation

- **An answer in the wrong place.** Lines must match exactly, every
  field of a form is filled before it is stored, and a person compares the marked page with the original.
  The person reviews before signing.
- **An outdated form is submitted.** The version date is in every
  `docs_list_fields` result and on the gallery card, with a link to the source.
- **People take us for the government.** The card and guide say the form is
  provided for convenience and is not from the agency.
- **Form text used to steer an agent.** Labels and help are written by us and
  reviewed. Values are user data and are described to the agent as such.
- **Load.** The routes keep the global throttle; fill and export get a lower
  limit of 20 a minute per user, as "Use template" has.
- **Existing rendering bugs show in a PDF someone submits.** Two are known: a
  row split across pages leaves clipped text in both pages' text layer, and the
  수입인지 box of 자동차양도증명서 sits above clause 9 instead of beside it. The
  first is fixed before the export tool ships; a form with the second kind is
  not offered until it matches its official PDF.

## Phasing

0. **Measure.** Done on a developer machine ([Measured cost](#measured-cost)).
   Repeat on the production image after the first deploy; the timeout and queue
   limits have room but were not tuned there.
1. **Field list and fill.** Types, line reader, `fillDocsFields`, the column,
   the copy, `docs_list_fields`, `docs_fill_fields`. One form: 정보공개 청구서.
2. **PDF.** Move the exporter, bundle fonts, worker, links, `docs_export_pdf`,
   and the clipped-text fix.
3. **Catalog.** `catalog:fields`, the checks, and about 10 one-page forms
   people submit themselves. 세금계산서 stays a test fixture: businesses issue
   those electronically.
4. **Try it in Muse and Claude** with people who did not build it, before
   announcing it.

## Open questions

- **Hundreds of thousands of forms.** Four things have to change, in a design of
  their own: create the document when a person picks a form instead of
  publishing one for each; a database index with search by agency, rule and
  form number; which forms may be filled when no person has compared each field
  list; and the terms of use of sources other than rules' own forms.
- **Noticing revisions.** Compare against 국가법령정보센터 by hand every quarter,
  or poll its API? Decide after phase 3, when the number of forms is known.
- **Agency requirements.** Some agencies take only their own web form or a
  signed original. Each form's `help` should say how it is submitted; who checks
  that is not settled.
- **Several people on one form.** A lease report is signed by two parties. For
  now both work in the same document.

## Rejected alternatives

- **Extend `docs_replace_text` with cell addresses.** The agent would have to
  find each blank itself, on every run, which is how the special terms ended up
  in clause 7.
- **Fill the official PDF directly.** Those PDFs have no form fields, so it
  means drawing at coordinates. Nothing would reflow, and the person could not
  correct the result in the editor.
- **Turn forms into `form` documents.** The agency expects its own layout.
- **Save the PDF as a workspace document.** It leaves a permanent copy of
  personal data nobody asked to keep. A person can still export and upload one.
