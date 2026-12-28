---
name: docs-export-docx
description: Export a Wafflebase word-processor document to .docx or .hwpx (Hangul)
safety: read-only
tools:
  - wafflebase docs export
---

# Export to DOCX

## When to Use

When the user wants a `.docx` copy of a word-processor document — for
editing in Word/Google Docs, archival, or downstream tools that accept
OOXML. For Hancom Hangul (한글), export `.hwpx` instead: the same command
with that extension. HWPX export is beta: its files have not been checked in
Hangul itself.

## Commands

### Whole document

```bash
wafflebase docs export <doc-id> output.docx
```

Format is auto-detected from the `.docx` extension. Pass
`--format docx` explicitly for non-standard filenames.

### Hangul (.hwpx)

```bash
wafflebase docs export <doc-id> output.hwpx
```

What the format or the CLI cannot write (WebP images, rotated images,
first-page headers…) is counted in one line on stderr. The binary `.hwp`
format can be imported but not exported.

### Pipe to stdout

```bash
wafflebase docs export <doc-id> - --format docx > output.docx
```

### Overwrite

```bash
wafflebase docs export <doc-id> output.docx --force
```

Without `--force`, the CLI refuses to clobber an existing target.

## `--pages` Note

DOCX and HWPX have no native page concept — Word repaginates on every open
based on the user's printer/system fonts. The CLI prints a stderr
warning ("<FORMAT> has no page concept — exporting full document, --pages
ignored.") and exports the whole document.

To get exact page subsets, export to PDF instead — see
`docs-export-pdf.md`.

## Header / Footer

DOCX and HWPX always include the document's `header` / `footer` regions when
they exist. The `--include-header-footer` flag is accepted for parity
with the JSON/Markdown commands but does not change their output.

## Safety

`read-only` (server-side). Local file writes refuse to overwrite
without `--force`.
