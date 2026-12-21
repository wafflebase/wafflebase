# Template review rubric

The vision rubric of `docs/design/template-catalog-scaling.md` §2.2, made
checkable per document kind. The reviewer judges only what it can see in the
rendered PNGs, the listing metadata and the brief.

- Any **R** finding → verdict `reject`.
- Otherwise any **F** finding → verdict `fix`.
- Otherwise → `pass`. A note that would not change the verdict is not a
  finding; leave it out.

## Per page (every rendered image)

| # | Check | Sev | Fails when |
|---|---|---|---|
| 1 | Typos and grammar | F | A misspelling, broken grammar, inconsistent capitalisation between parallel items, or malformed placeholder syntax (`<team` or `[team]` instead of `<team>`, mixed styles in one template) |
| 2 | Language match | R | Title, description, canvas text and listing `locale` are not all the same language (an `en` listing with Korean canvas text, a `.ko` listing with English headings). Placeholders count: a ko template uses Korean placeholder words |
| 3 | Hierarchy | F | No single focal element, or the title is not visibly dominant over body text |
| 4 | Contrast the lint cannot see | F | Text over an image, gradient or decorative shape is hard to read |
| 5 | Whitespace and balance | F | Content crammed into one region with the rest empty, an empty bottom half, uneven gutters between cards meant to match |
| 6 | Visual-only breakage | F | Clipped or overflowing glyphs, misaligned cards, overlapping elements, a stray shape, a seam. Also tag the finding `lint-candidate`: the lint rules passed it |

## Per template

| # | Check | Sev | Fails when |
|---|---|---|---|
| 7 | Misleading listing | R | The title or description promises something the content is not (a "budget" that has no totals, a "roadmap" with no time axis) |
| 8 | Fabricated specifics | F | Real company or person names, or real-looking figures presented as fact. Placeholders (`<team>`, `$0`, `—`) and plainly illustrative sample rows are fine |
| 9 | Coherence with the brief | F | The content does not follow the brief's summary and fields, in order; a brief field has no place in the template, or the template asks for something the brief never mentions |
| 10 | Near-duplicate | R | `pairs.json` names another template and the two serve the same purpose with the same structure. A pair that differs in structure or audience is not a finding |

## What each kind adds

What "page" means, and the kind-specific signs of checks 3–8.

**Slides** — pages are `slide-N.png`; the cover is slide 1 cropped to the
card. One idea per slide; the layout fits the idea (a statement on a
main-point slide, a metric on a big-number slide). The title slide reads as a
cover, not a body slide. Placeholder text must fit its frame with room for a
realistic replacement. A run of three or more identical-looking body slides
is check 5.

**Sheet** — the cover is the grid. The header row is visually distinct and
readable; columns are wide enough that labels and values are not cut off
(check 6); totals stand out (check 3). Status colours follow the §2.5 palette
and read as status, not decoration. Sample rows are round, generic and few
enough to see the structure; a `#REF!`, `#NAME?`, `#DIV/0!` or `#VALUE!` on
the canvas is check 6.

**Doc** — the cover is page one. One title at the top, headings step down
without skipping a level, no runs of empty paragraphs. Prompt text
(`<project>`, "Describe …") is clearly instructional, not body copy.

**Note** — the cover is the rendered markdown. A clear heading outline;
checklists and tables render as such, not as raw syntax.

**Board** — the cover is the whole canvas. Section titles are legible at card
size; sections align on one rhythm; prompt stickies are short and sit inside
their section; nothing important falls outside the frame.

**Form** — the cover is the form's card, its opening questions. Question wording is clear
and neutral, options are mutually exclusive where single-choice, and required
markers are used deliberately. A form that collects sensitive data
(passwords, payment details, government ids) without obvious purpose is
check 7.

## Finding shape

```json
{ "id": 6, "severity": "F", "page": "slide-3.png",
  "what": "The right card's last line is clipped at its bottom edge.",
  "fix": "Shorten the line or drop one bullet from that card.",
  "tags": ["lint-candidate"] }
```

`id` is the check number above, `page` is the image file (or `"listing"` /
`"template"` for checks 7–10), `what` says what is visible, `fix` says what
would resolve it. Quote the exact text for checks 1, 2 and 8.
