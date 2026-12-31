---
title: docs-footnotes-sections
target-version: 0.7.5
---

# Footnotes on Their Page, and Landscape Sections

**Status: built.** The decisions, and where the result differs from the
proposal, are at the end.

## Summary

A Docs document has no footnotes and one paper. The importers put footnotes at
the end of the document and lay landscape sections out portrait. This adds
both to the model: a footnote stands at the bottom of the page that refers to
it, and a section can turn the paper.

They are one document because both change the same thing: how much room
`paginateLayout` has on a page. They can be built and shipped apart.

### Why

Of 377 public HWP documents compared with their official PDFs, 372 import with
the right page count. For four of the other five the cause is here:

| Document | Pages, PDF / ours | Cause | Checked by |
|---|---|---|---|
| 156362343-1 | 16 / 17 | 3 footnotes at the end | right with the notes left out |
| 156563973-1 | 3 / 4 | 1 footnote at the end | right with the notes left out |
| 156305254-1 | 19 / 21 | 16 landscape pages | the 16 match when all is landscape |
| 118500-1 | 21 / 24 | 1 footnote, and a face of unknown width | 23 with the notes left out |

So this can bring the count to 375, not 377. The two others were fixed in the
import: 118500-1 is set in a face with narrow syllables (`SYLLABLES` in
`view/hangul-faces.ts`), not in squeezed ones, and 156481792-1 has a table in
front of the text beside pictures (`tablesBesidePictures`).

The features are rare in this corpus: of 626 downloaded files 9 have footnotes
(22 in all, each of one paragraph; 6 of the 22 are referred to from a table)
and 4 mix orientations. None has endnotes. The stronger reason to build them is
that they are ordinary word-processor features, both on the
[roadmap](docs-wordprocessor-roadmap.md) (phases 4.3 and 6), and that DOCX
imports have the same gap.

### Goals

- Footnotes: stored, laid out at the bottom of the page, numbered by order,
  editable, in the editor and in PDF, DOCX and HWPX.
- Landscape and portrait sections in one document, in the same places.
- HWP, HWPX and DOCX imports use both.
- No change to the layout of a document that has neither.
- A document stays intact when an older client or backend edits it.

### Non-Goals

- Endnotes. They keep going to the end of the document, as today.
- Paper of different sizes in one document, or headers and footers per
  section. Only the orientation changes.
- Restarting numbers per page or section, custom marks, other number formats.
- Comments on the text of a footnote.
- Footnotes in headers, footers, text boxes and footnotes.
- Turning the footnotes of documents already imported into real ones. They need
  a new import.

## Proposal Details

### Footnotes: storage

```ts
interface Document {
  footnotes?: Footnotes;
}
interface Footnotes {
  notes: Footnote[];
  /** px; absent = `FOOTNOTE_SPACING`. */
  spaceAbove?: number;  // body to line
  spaceBelow?: number;  // line to first note
  spaceBetween?: number;
  /** Behind a number, in the text and at the note: Hangul's `1)`. */
  suffix?: ')' | '.';
}
interface Footnote { id: string; blocks: Block[] }

interface InlineStyle {
  /** This inline is one character that stands for the number of that note. */
  footnote?: string;
}
```

The reference is an inline of one character, as the page number is today
(`InlineStyle.pageNumber`). Its number is computed at layout from the order of
the references, never stored, so two people adding notes at once can not make
the same number twice.

The notes are a **second Yorkie `Tree`, `root.notes`**, not a part of
`root.content`:

```
root.content  doc > header? block* footer? …      (unchanged)
root.notes    notes > footnote{id} > block*       (new)
root.notesFormat   the spacing and suffix, as JSON (new, like `stylesJson`)
```

| Option | For | Against |
|---|---|---|
| **A. A tree of its own** (proposed) | Older code never touches it. Paths in `root.content` stay as they are | The store has to say which tree a path is in: 33 uses of `root.content` in `YorkieDocStore` to go through. The tree has to exist before the first note, see below |
| B. A node behind the regions in `root.content` | Reuses the header and footer code | The backend inserts at the end of the body by looking for a region it knows (`insertDocsBlocks`). One without the change puts blocks behind the notes, and the editor's paths are then wrong |
| C. Body paragraphs with a mark, moved down at layout | No change to the tree | Everything that walks `doc.blocks` has to skip them: caret moves, merging, lists, exports, Markdown |
| D. The text as an attribute of the reference | Copy, delete and undo need nothing | Two people typing in one note overwrite each other |

The danger in B is real: the frontend ships on merge and the backend is
released by hand, so they differ for a while each time. It ends once the
backend is released, so B is the fallback if A fails in practice.

**Creating the tree.** `root.notes` is one value of the root, so if two people
each create it, the later one wins and the other's notes are gone. It is
therefore made empty with the document, by an import, and when an editor opens
a document without it, outside the undo history (undoing the edit that made it
removes the tree). Two people opening an old document at the same moment can
still both make it, before either has a note. A reference without a note shows
an empty one that can be typed in.

**Lifetime.** Deleting a reference leaves its note in the tree, unshown, so
that undo and a concurrent edit find it again. Notes without a reference are
left out of exports and copies. They are removed only by a write of the whole
document. Pasting a reference copies its note under a new id.

**Older clients** show the placeholder character and no note. Editing around it
keeps it. Replacing the whole paragraph drops the reference, as with every
attribute an older client does not know. The placeholder is `*`, so the page
still reads as if a note were meant.

### Footnotes: layout

1. Lay out each note at the width of the text of its page with
   `computeLayout`, as regions are.
2. In `paginateLayout`, a line that refers to notes needs its own height and
   that of the notes, and, for the first ones on the page, the space and line
   above them. If that does not fit, the line goes to the next page with its
   notes.
3. A note taller than the page leaves is split by lines: at least one line
   stays with the reference, the rest opens the note area of the next page. The
   notes of a page never take more than the share that headers and footers may
   (`MIN_BODY_SHARE` keeps a quarter for the body).
4. `LayoutPage.notes` holds the lines and where the area starts, for the
   canvas, PDF, hit test and caret alike.

This stays one pass: a line is placed once, and the room its notes take only
makes the page shorter for what follows. No page is laid out again.

The room has to be asked for in one place. Today the end of the page is
compared in several (`fitHeight`, `startHeight`, `heightKeptWith`,
`tableOverhang`, row splitting), and earlier work on this branch had defects
each time one of them was missed. So the first step is a refactor without any
change in behaviour: one function for the height that is left on a page.

A row of a table brings the notes of the lines it shows on that page. Where it
splits, each part brings its own.

Hangul's spacing (above, below, between) is in the file. Its rule for when a
note goes on to the next page is not known and is to be measured, not assumed.
The nine documents are few for that.

### Footnotes: editing

- `EditContext` gets `'footnote'`, with the id of the note. It works like
  editing a footer: a click on the note enters it, `Esc` or a click on the body
  leaves it.
- Insert > Footnote (`Cmd/Ctrl+Alt+F`, as in Google Docs and Word) adds a
  reference at the caret and puts the caret in the new note.
- A double-click on a reference goes to its note, as in Word and Google Docs.
  A click only places the caret, or text beside a number could not be reached.
  Backspace on a reference deletes it.
- On a phone, where the text is shown without pages, all notes stand at the
  end.

### Landscape sections

A section already marks its first block with its margins
(`BlockStyle.pageTop`, `pageBottom`). Orientation joins them:

```ts
interface BlockStyle {
  /** From this block on, on a new page. */
  pageOrientation?: 'portrait' | 'landscape';
  pageLeft?: number;
  pageRight?: number;
}
```

The alternative, a list of sections in the document with their page setups, is
what Word has. It would allow headers per section. It also needs block ranges
that hold when two people insert, delete and move at their edges, which a mark
on a block gives for free. The marks can be turned into such a list later, so
this does not close the way.

**A mark can be lost** with its block: deleting the first paragraph of a
landscape section turns the section back. Where a deletion or merge removes a
marked block, the mark moves to the block after it. Splitting the block leaves the
mark with its first half, and copies do not carry it.

What assumes one paper today:

| Place | Change |
|---|---|
| `computeLayout(blocks, measurer, contentWidth)` | Width by block; the cache is keyed on it |
| `getPageYOffset` | `pageIndex * height` becomes a running sum, computed once per layout |
| `getPageXOffset`, about 25 calls | Takes the page |
| `getTotalHeight`, click to page | From the running sum |
| Canvas width and zoom to fit | From the widest page |
| Ruler | Of the page with the caret |
| Headers and footers | Laid out once per width in use |
| PDF | `addPage` with the size of each page |
| DOCX, HWPX | A section per mark, which they write already for margins |
| MCP preview, CLI pages | Use the shared functions |

The Page Setup dialog keeps changing the document's paper. Whether it also gets
"from here on" is left open; imports do not need it.

### Files

| Format | Footnotes | Orientation |
|---|---|---|
| DOCX in | `w:footnoteReference`; `docx-notes.ts` collects them already | `w:pgSz` of each `w:sectPr` |
| DOCX out | `word/footnotes.xml` with its separators, relationship, content type | `w:orient` of the section |
| HWP / HWPX in | the note control; spacing from `footNotePr` | the page definition of the section |
| HWPX out | `hp:footNote` in the run | `hp:pagePr` of the section |
| PDF | lines of `LayoutPage.notes` | size of each page |
| Markdown out | `[^1]`, and the notes at the end | none |
| Plain text out | the number, and the notes at the end | none |

### Order of work

1. One function for the height left on a page. No change in behaviour, checked
   on the 536 documents.
2. Orientation: layout, canvas, PDF, then imports and exports.
3. Footnotes: storage and layout, PDF, then imports and exports.
4. Footnotes: editing.

Each step is measured on the corpus and kept only if no document loses its page
count. Steps 1 to 3 do what the import needs; 4 makes it a feature. An import
must not write footnotes before 4 can at least enter and edit them: today their
text can be edited, and that must not get worse.

### Pull requests

One, for both features, on top of the two of the import and export work. It is
large to review; the commits follow the order above.

### Risks and Mitigation

| Risk | Mitigation |
|---|---|
| Page breaks change in documents without either | Step 1 alone, compared on the corpus and the visual baselines |
| An older backend writes over the notes | They are in a tree it does not know |
| An older client rewrites a paragraph and drops the reference | The note stays and undo brings the reference back. Accepted for the time both versions run |
| A section or a page becomes slow with many notes | Lay notes out once, cached like blocks; a page's note area is capped |
| Hostile files: thousands of notes, or one of many pages | Same caps as headers; a note is split, so each page takes at least a line of it and of the body |
| Undo over two trees | One `doc.update` writes both. Tried with `@yorkie-js/sdk` 0.7.34 and one client: one undo takes back the reference and the note, one redo brings both back. With two clients the undo takes back only one's own note, and both converge. Redo brings the note back as it was added: what another person typed in it meanwhile is lost |
| Two people create `root.notes` at once | Tried: the notes of one are lost and their references stay. So it is made empty ahead of the first note, see above |
| Rules are fitted to nine documents | Keep them simple, and report what does not match |

### Decisions

1. Footnotes in a tree of their own (A), not in the body's (B).
2. Orientation as a mark on a block, not a list of sections.
3. Only orientation, not other paper sizes; endnotes stay at the end.
4. One PR for both.

### Known limits

- A DOCX footnote with a mark of its own or numbers other than decimal, and one
  referred to from another note, still go to the end of the document.
- A second reference to one note, which only a file or a paste into an older
  client can make, is left out of DOCX and HWPX: each would show a note more.
- Word has no setting for what follows a number, so `1)` is `1` in DOCX.
- Markdown import does not read `[^1]`.
- An older client types into the run of a reference beside it. Only the `*` of
  such a run is drawn as the number; the rest is text (`referenceParts`).
- Undo and then redo of a footnote put in the middle of a run brings its number
  back at the end of the paragraph. Yorkie counts the split of the run and the
  insertion apart; an inline picture has the same. Writing the rest of the run
  anew would avoid it, and lose what someone else types there meanwhile.
- Opening an old document for editing writes the empty `root.notes` once.
