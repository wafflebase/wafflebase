---
name: docs-import-docx
description: Import a .docx, .hwp or .hwpx file as a new (or replacement) Wafflebase document
safety: write
tools:
  - wafflebase docs import
---

# Import a DOCX or Hangul (HWP/HWPX) File

## When to Use

When the user wants to bring a `.docx` (Word) or `.hwp` / `.hwpx`
(Hangul) file into Wafflebase — either as a brand-new document or as a
replacement for an existing one.

The same command handles every format. The CLI picks the importer from
the file's bytes (a renamed file or stdin still works), falling back to
the extension when the bytes are ambiguous. Hangul support covers HWPX,
HWP 5.x (including distribution/배포용 documents) and legacy HWP 3.x.

## Variants

| Variant                    | Safety       | Notes                                       |
| -------------------------- | ------------ | ------------------------------------------- |
| Default (new doc)          | write        | POST `/documents` then PUT `/content`       |
| `--replace <id> --yes`     | destructive  | PUT `/content` only; overwrites in place    |

## Commands

### Create a new document

```bash
wafflebase docs import draft.docx
wafflebase docs import draft.docx --title "Final Draft"
wafflebase docs import 보고서.hwp
wafflebase docs import report.hwpx --title "Quarterly Report"
```

Without `--title`, the CLI uses the file basename minus its extension
(`draft.docx` → `draft`).

### Read from stdin

```bash
cat draft.docx | wafflebase docs import -
```

`-` reads bytes from stdin. The default title becomes `Untitled`
because there's no path to derive one from.

### Replace an existing document

```bash
wafflebase docs import revision.docx --replace <doc-id> --yes
```

`--replace` is **destructive** — it overwrites the document's content
without an undo path. Always pair with `--yes` (non-interactive) or
respond `y` to the interactive prompt (TTY).

Without `--yes` on a non-interactive shell, the CLI exits with:

```json
{ "error": { "code": "CONFIRMATION_REQ", "message": "Pass --yes to confirm replacing document \"<id>\"." } }
```

`--dry-run` is exempt: a preview writes nothing, so it neither prompts
nor requires `--yes`.

### Dry-run

```bash
wafflebase docs import draft.docx --dry-run                       # POST + PUT preview
wafflebase docs import revision.docx --replace <id> --dry-run     # PUT preview only
```

`--dry-run` skips the network and prints the request that *would* fire.
The JSON also carries the `format` and `notices` described below, so check
them before a `--replace`.

## Image Handling

Image inlines from the .docx are encoded as `data:` URLs and embedded
directly in the imported document JSON. No external image upload
endpoint is involved (yet) — the entire document is self-contained.

WMF, EMF, TIFF and compressed BMP images can't be shown and the CLI has no
canvas to convert them, so they are left out. The stdout JSON then adds
`"format": "docx"` and `notices` with the count under `unsupportedImages`,
and stderr gets the same line unless `--quiet`.

## Hangul Import Notices

A Hangul import is best-effort. Its stdout JSON adds the detected
`format` (`hwpx`, `hwp5` or `hwp3`) and `notices`, the lossy-conversion
counters (empty for a clean import):

```json
{
  "id": "<doc-id>",
  "title": "보고서",
  "format": "hwp5",
  "notices": [{ "kind": "equations", "count": 2 }, { "kind": "shapes", "count": 1 }]
}
```

Without `--quiet`, the same counters go to stderr as one line
(`Imported hwp5 with notices: equations=2, shapes=1`). Equations become
text placeholders; drawing shapes, OLE objects and charts are dropped;
multi-column sections become one column; even/odd-only headers and
footers are dropped. TIFF and compressed BMP images are skipped in the CLI
(no canvas to convert them) and counted under `unsupportedImages`.

## Errors

- `INVALID_DOCX` — the file is not a parseable .docx (missing
  `word/document.xml`, malformed zip, etc.)
- `INVALID_HWP` — the file is not a readable .hwp/.hwpx, is an
  unsupported version, or trips a safety limit (size, nesting)
- `ENCRYPTED_HWP` — the Hangul document is password-protected; it cannot
  be imported (ask for an unprotected copy)
- `CONFIRMATION_REQ` — `--replace` without `--yes` on a non-TTY shell
  (not raised under `--dry-run`)
- `HTTP_ERROR` — the server rejected the create or content PUT

## Safety

- Default: **write** — creates a new document
- `--replace`: **destructive** — overwrites existing content
