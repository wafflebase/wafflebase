# MCP content quality — todo

Goal: content Claude writes into Wafflebase through the remote MCP server
should reach the quality of a hand-designed claude.ai artifact. A review of
one real project (a product plan doc, a 10-slide deck, a board and a sheet)
found the gap is not substance but presentation, and traced it to the
server: it teaches mechanics only, its docs Markdown path drops what the
editor supports, Claude cannot place images or draw on boards, and it has
no way to see what it made.

Branch `agent/mcp-content-quality`, one PR. Parallel workstreams with strict
file ownership; shared plumbing was wired first.

## 0. Shared plumbing (integrator)

- [x] Empty `GUIDE_TOOLS`, `IMAGE_TOOLS`, `BOARD_TOOLS`, `PREVIEW_TOOLS`
      modules registered in `TOOLS`
- [x] `ToolResult`/`Output` can carry images (`images: ToolImage[]`)
- [x] Contract-spec fixtures split per area under `contract-fixtures/`

## W1. Guidance and instructions (P0-1, P2-8, P1-7)

- [x] `guide` tool: topics `docs`, `slides`, `boards`, `sheets`,
      `diagrams`, `editorial`, `markdown` (the extended syntax)
- [x] Server instructions: call `guide` before creating; write a new
      document whole from a planned outline; revise by rewriting, not by
      appending change notes; mention templates
- [x] One-line `guide` pointers in create/insert tool descriptions
- [x] `docs_replace_text` with zero matches answers a tool error with the
      nearest candidate text instead of silent success

## W2. Docs rich Markdown (P0-3)

- [x] Images `![alt](url "WxH")` → inline image (Wafflebase image URLs)
- [x] Callouts `> [!NOTE]` / TIP / IMPORTANT / WARNING / CAUTION
- [x] Blockquotes and fenced code styled as such
- [x] `{.title}` / `{.subtitle}` heading attributes
- [x] Paragraph `{align=center}`, inline `[text]{color=#hex bg=#hex}`

## W3. Images and boards (P0-4, P1-5)

- [x] `upload_image` tool (base64) → `{ imageId, url, width, height }`
- [x] Board tools: sections/frames, free text, move/resize/recolor/delete
      elements, connectors with labels

## W4. Slides (P1-6, P2-9 slides part)

- [x] `slides_build`: a whole slide from one spec, placeholders by role
- [x] Rich text in text elements (bullets, bold, italic, colour)
- [x] Tables, slide background/theme, more layouts (big number, quote,
      image + text, section)
- [x] Lint: minimum type size, vertical budget, fake-table detection

## W5. Preview and docs lint (P0-2, P2-9 docs part)

- [x] `render_preview`: PNG of a slide / board viewport / docs page
- [x] `docs_lint`: missing lead sentence, bullet walls, paragraph-length
      table cells, appended change notes, empty sections

## Integration

- [x] Contract fixtures, `docs/design/remote-mcp.md`, user-facing docs
- [x] `pnpm verify:fast`, backend MCP specs, package tests, builds
- [x] Self-review (3 rounds), PR

## Review

- 62 MCP tools (was 47): `guide`, `upload_image`, seven board tools,
  `slides_build` / `slides_add_table` / `slides_set_background` /
  `slides_set_theme`, `render_preview`, `docs_lint`; extended docs
  Markdown; `docs_replace_text` errors on no match.
- Verified: `pnpm verify:fast` green on every commit (backend 6216+,
  frontend 6501, slides 3251, docs 2372, cli 1385, board 191 tests); real
  PNGs of a Korean slide and doc page inspected by eye.
- Self-review: 3 rounds (bound). Round 1: 3 blocking, round 2: 8, round 3:
  3; all fixed. Round 3's fixes landed after the last round, so a person
  should review that commit first.
- Known limitations: previews are approximate (estimated text metrics;
  charts drawn as placeholders); slide text Markdown treats each line as a
  paragraph (unlike docs); code/callout boxes are recognised by their
  styling, so a hand-restyled box exports as a table; list markers in large
  slide text sit close to the text (existing editor geometry).
