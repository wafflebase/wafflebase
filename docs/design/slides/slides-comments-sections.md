---
title: slides-comments-sections
target-version: 0.7.3
---

<!-- Make sure to append document link in design README.md after creating the document. -->

# Slides Comments and Sections

## Summary

A deck has review comments, through the comments module the other editors
share, and named sections of its slide list. Both come in from PPTX and go back
out to it.

### Goals

- Threads on a slide, an element or a point, with replies, resolve and
  mentions; pins on the canvas and the side panel, on desktop and phone.
- Sections that stay a valid grouping under concurrent slide moves, and when a
  client that knows no sections edits the deck.
- PPTX import and export of both. What an import leaves out is counted.

### Non-Goals

- Starting a comment on a range of text. An imported one keeps its range.
- Reactions on comments and comments assigned as tasks. An import counts them
  in `commentExtrasDropped`.

## Comments

### Data

`root.comments[threadId]` is a flat map beside the slides, as on a board, not a
list inside each slide, so a thread outlives the slide it is on.

```ts
type SlideCommentAnchor = {
  kind: 'slides';
  slideId: string;
  elementId?: string;
  u?: number; v?: number;  // share of the element's frame
  x?: number; y?: number;  // slide px: the point, or the element's last place
  text?: { start: number; length: number; quote: string };
};
```

`MapCommentStore` (`components/comments/map-comment-store.ts`) is the store of
the board and of slides; each gives it a codec for its anchor. Threads are not
part of `SlidesDocument`: `importPptx` returns them beside the document, and
`exportPptx` takes them as an option.

`text` is a part of the element's text, in the positions Office counts: a return
per paragraph end and a vertical tab per line break ([MS-ODRAWXML] 2.29.3.23).
It stands while the text there still reads `quote`, and the panel then names the
quote. Once the text changed, the thread is on the element.

### When the thing commented on changes

| Event | The thread |
|---|---|
| Element moved, resized, grouped | follows it (`u`, `v`) |
| Element deleted, or dropped by a layout change or an ungroup | keeps its last place, written to `x`, `y` in the same change; the pin is dimmed |
| Slide deleted | stays in the panel as "Deleted slide"; no pin |
| Either deletion undone | is on it again, since ids come back |
| Slide, element or document duplicated | is not copied |

### Who may do what

As in a word-processor document: everyone who can open the deck reads the
threads; a signed-in reader who may edit writes them. A viewer, an anonymous
visitor and a preview of an older version get no composer, menu entry or
shortcut, and mounting a view never writes. A share link sends no
notifications, as it names no document.

### UI

`SlidesCommentsProvider` is mounted by the four slides layouts (desktop, phone
and their shared-link versions), which own the right-hand slot. It holds the
threads, their places, the open thread and the one being written.
`SlidesCommentLayer` lies over the slide, inside a box of its size, and places
pins in percent, so zoom needs no work. Resolved threads have no pin unless
open. A comment starts from the canvas and element menus (long press on touch),
from Mod+Alt+M, or from the button in the panel. Below the `dock` breakpoint
the panel is a bottom sheet, which closes while a comment is written, since it
would cover the composer.

### REST, MCP, CLI

`POST documents/:id/comments` takes `{ body, slideId, elementId?, x?, y? }` for
a deck; `GET` adds the slide's 1-based number and `orphaned`. `comment_add` and
`wafflebase comments add` have the matching arguments. `PUT content` takes
`comments` for imports: they are merged by id, delete nothing, and always
become plain imported names, so the route cannot write in a user's name.

### PPTX

| File | Read as |
|---|---|
| Classic `<p:cm>` | a thread at `<p:pos>`, in eighths of a point ([MS-OI29500] 2.1.1137); `p15:threadingInfo` joins replies |
| Modern `<p188:cm>` ([MS-PPTX] 5.14) | a thread with its replies; `resolved` and `closed` are resolved; the shape a moniker names is the element, and `ac:txMk` its text range |

A range in a table cell, one that does not fit the text, and one over 10,000
characters fall back to the shape; a shape that is not in the slide falls back to
the slide. `commentAnchorsWidened` counts both. A comment that is also a task
(assignee, dates, title, progress) or has reactions keeps its text and is counted
in `commentExtrasDropped`.

An author in a file is only a name. It is stored under the id `import:<name>`,
which no account can have, mentions become plain text, and nobody is notified.
Such comments are marked "(imported)".

Export writes modern comments, which hold the resolved state, the replies and
the shape. Authors are written by name with the provider `None`; our user ids
stay out of the file. A thread whose slide is gone has no place in the file and
is left out, and `onCommentsDropped` reports how many: a warning in the editor, a
line on stderr in the CLI. One whose element is gone becomes a point.

Not given by the specifications, so chosen here: `timeZoneBias` is minutes to
add to reach UTC, as in Windows; a time without a zone is UTC; an element
comment without `<p188:pos>` is pinned to the top-right corner; the optional
`<ac:context>` of a text range, a hash of the whole text, is not written, since
the specification does not say whether the last return counts.

## Sections

```ts
SlidesDocument.sections?: { id: string; name: string }[]; // in order
Slide.sectionId?: string;
```

The slide order and the tags are separate CRDT values, so concurrent moves, or
a client without sections, can leave a tag that disagrees with the order.
Readers therefore never use the tags directly. `sectionSpans(deck)` gives
contiguous spans that cover every slide once: the longest run of tags in the
order of the list stands, and any other slide joins the section of the slide
before it. An edit first writes the tags that differ from what is shown. A
client that knows no sections keeps an ordinary slide list.

- The first section of a deck puts the slides before it in a default one.
- Removing a section keeps its slides, in the section before it, or after it.
- A move takes the section of the drop target; Move up and Move down at the
  edge of a section change the section.
- Collapsing is per viewer and is not stored.

`p14:sectionLst` is read and written with its ids. A slide it does not list
joins the section before it.

## Risks and Mitigation

| Risk | Mitigation |
|---|---|
| Peer-written or `PUT` values are malformed | Threads and sections are read entry by entry; a bad one is skipped |
| A comment edit is undone by Mod+Z in the editor | Known, and the same on a board |
| Undo does not reach an edit of a section or slide that was removed or added again after it | Known: the history of the Yorkie SDK names the old object |
| Placing threads on every change of a large deck | Only the slides with threads are read (`readSlides`) |
