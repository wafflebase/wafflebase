---
title: mcp-preview
target-version: 0.7.2
---

# Server-side previews and docs lint for agents

## Summary

An agent building a deck, board or doc through the MCP server could not see
what it made: `slides_lint` reported zero findings while the layout was poor,
and nothing showed overlap, density or empty areas. `render_preview` returns a
PNG of a slide, a board viewport or a docs page, rendered on the server from
the live content. `docs_lint` reports structural writing problems in a doc,
each tied to a block id.

### Goals

- A picture of the current content (not a stale thumbnail) in one tool call,
  faithful enough to judge placement, overlap, hierarchy, density and empty
  space; Korean text renders.
- A reusable v1 route: `GET /api/v1/workspaces/:ws/documents/:id/preview`.
- The SVG stage is pure and testable without the rasterizer.

### Non-Goals

- Pixel parity with the editor canvas. The preview is labelled approximate.
- Notes, sheets, forms. `read_document` covers them.
- Replacing the client-rendered list thumbnails
  ([document-thumbnails.md](document-thumbnails.md)).

## Proposal Details

### Choosing the render path

| Option | Verdict |
| --- | --- |
| Run the product's canvas renderers in Node (`@napi-rs/canvas`) | Rejected. The renderers live in the browser entry of `@wafflebase/slides` and reach for the DOM, `Image` and `OffscreenCanvas`. `@napi-rs/canvas` is only in the lockfile as an optional dependency of the frontend's `pdfjs-dist`, so the backend cannot resolve it. |
| Headless Chromium (the `render:slides` harness) | Rejected for a request path: it adds a browser to the backend image, takes seconds per render, and costs a lot of memory. |
| Use the stored `lg` thumbnail | Rejected as the main path. It is stale by design, exists only after a client has opened the document, and shows only the first slide or page. |
| **Scene model → SVG → resvg PNG** | **Chosen.** The scene model is plain data, and the geometry helpers are already node-safe exports. Text is laid out by the same docs engine (`computeLayout`, `paginateLayout`), run with the slides `estimateMeasurer`. |

The SVG reuses the engine wherever it can:

- Shape outlines come from the slides `presetLayers`. They are `Path2D`s,
  so for one synchronous call the renderer swaps in a recording `Path2D` and
  reads the commands back as SVG path data. The ~180 preset shapes therefore
  have exactly the editor's geometry.
- Connector routes come from `buildConnectorPath`, and group descendants are
  placed by `buildElementWorldLookup`.
- Docs pages use the real pagination. Tables use `LayoutTable` and list
  markers follow `paint-layout.ts`.

Some things are approximated:

- Glyph widths are estimated, so a line break can land one word differently
  from the editor. This is the same caveat `slides_lint` carries.
- Images that cannot be fetched, and charts that do not say how they look
  (no `data.format`, see [slides-charts.md](slides/slides-charts.md)), are drawn
  as labelled placeholders.
- Imported effects are SVG filters, at most 100 per picture and only on the
  outermost of nested groups. App-made shadows, image brightness and contrast,
  and docs headers and footers are not drawn. `hsl` recolorings are SVG's
  `hueRotate` and `saturate`, which keep other luminances than HSL does.
- 3-D (`preview/solid.ts`) is baked by the same `bakeSolid` as on the canvas,
  into PNG light maps blended over the flat shape, but coarser: 40,000 cells an
  element, 300,000 a picture, after which elements stay flat and are counted in
  `notes`. The last 32 bakes are kept between requests. Turned text has one plain
  dark side and no bevels: its outline is not known here. For the same reason a
  dashed line is bevelled as if it were solid, without an end at each dash.
- Each distinct glow, shadow, inner shadow or reflection on a line of text is one
  more copy of the line. A picture has at most 100 of them and about 150 kB of
  their markup (`TextBudget`); text past that is drawn without.
- A line with an underline of its own style, width or color has its words
  stretched to their estimated widths, for the underline to meet them.
- WordArt is the flat text once per triangle of a coarse mesh, or its glyphs one by
  one on a path. Both count against the same budget; past it the text stays flat.
- Gradients, patterns and picture clips are `<defs>` entries named by a hash of
  their content (`preview/paint.ts`), so repeats share one definition.

The response says what was approximated in `notes`.

### Rasterizer and fonts

`@resvg/resvg-js` (Rust resvg with prebuilt native binaries, and no system
Cairo or Skia) is loaded lazily and optionally (`preview/rasterizer.ts`). If it
is missing, the route returns the SVG with a note, and the MCP tool returns the
SVG as text. resvg reads TTF/OTF but not WOFF2. Fonts are registered in this
order:

1. Files in `PREVIEW_FONT_DIR`.
2. Pretendard Regular/Bold from the `pretendard` package (Latin and Hangul).
3. Noto Sans Symbols 2, Symbols and Math from `@expo-google-fonts` (OFL), for
   the pictographs and signs that imported symbol fonts become.
4. System fonts.

SVG text asks for the authored family first and falls back to Pretendard.

Rendering stays off the event loop. `toPng` calls resvg's `renderAsync`, which
renders on the libuv threadpool, and returns a promise. A process-wide gate
lets at most 2 renders run at once (`MAX_CONCURRENT_RENDERS`); the threadpool
has 4 threads by default and fs, dns and crypto share it. Up to 8 more renders
wait in FIFO order (`MAX_QUEUED_RENDERS`). Past that, a render fails with
`RasterizerBusyError` and the route answers 503 with a retry hint. Only the PNG
encoding of the finished pixmap (`asPng`) runs on the main thread, and the
pixel caps bound it.

The SVG stage (`renderPreviewSvg`) is synchronous and pure, so it is bounded
by its input:

- A scene draws at most 2000 elements (`MAX_SCENE_ELEMENTS`, group members
  included). A board region draws only the elements whose box meets it, so a
  smaller region reaches the elements an overview skips. The response notes
  how many were skipped.
- A docs page lays out at most the first 4000 blocks or 200,000 characters of
  the document (`MAX_DOCS_LAYOUT_BLOCKS`, `MAX_DOCS_LAYOUT_CHARS`). The block
  that crosses the character budget is clipped, so a single giant paragraph is
  bounded too. Later pages are not rendered, and the note says the page count
  is a lower bound.
- The headers and footers of a docs document (of the first, even and other
  pages) are laid out, though not drawn, because a tall one moves the body of
  its pages: at most 200 blocks or 10,000 characters each
  (`MAX_REGION_LAYOUT_BLOCKS`, `MAX_REGION_LAYOUT_CHARS`).

### Route

`GET .../documents/:documentId/preview` answers JSON so the loopback MCP
client and the CLI can read it like any other v1 route.

Query parameters:

| Parameter | Meaning |
| --- | --- |
| `slide` | 1-based number or slide id |
| `page` | 1-based docs page |
| `region` | `x,y,w,h` in board units |
| `width` | Output width in px, 160–2400 |
| `format` | `png` (default) or `svg` |

The response holds `format`, `mimeType`, `data` (base64 PNG) or `svg`,
`width`, `height`, `label`, `target`, `notes`, `renderedAt` and
`documentUpdatedAt`.

Access rules:

- The route uses the standard v1 guards and `getDocumentOrThrow`, so a
  document the caller cannot see is a 404.
- It is rate-limited per caller to 30 a minute (`UserThrottlerGuard`,
  `PREVIEW_THROTTLE`), on top of the process-wide render gate.
- A slide or page that does not exist is a 404. A type the route cannot render
  is a 400.
- Content is read the way `GET .../content` reads it (read-only Yorkie
  attach).

Images:

1. A dry run collects the `src`s the view actually paints.
2. Only this workspace's stored images are fetched from storage. Whether a
   `src` is one is decided by `classifyWorkspaceImageSrc`
   (`src/image/workspace-image-src.ts`), which the docs Markdown import uses
   too. It accepts `/api/v1/workspaces/<ws>/images/<id>` for the same
   workspace, relative or on the configured public API URL, and the editor's
   `/images/<id>`. Another workspace, another origin, a bad id or a malformed
   percent-escape is not fetched. Such an image, or a missing one, becomes a
   placeholder and never fails the render. At most 24 images and 16 MB in
   total are fetched.
3. They are embedded as `data:` URIs.
4. External URLs are never fetched, so the route makes no outbound requests.

### docs_lint

The lint core is `mcp/lint/docs-lint.ts`, a pure function over `Block[]`. The
tool is a thin adapter that calls `GET documents/:id` and then
`GET .../content`. Its rules:

| Rule | What it flags |
| --- | --- |
| missing-lead | A section with no lead sentence |
| bullet-wall | More than 7 list items in a row |
| long-cell | A table cell over 40 words |
| long-paragraph | A paragraph over 5 sentences or 120 words |
| generic-heading | Headings like "Overview" or "개요" |
| change-note | Appended change notes like "v0.2 갱신:" or "Update:" |
| empty-section | A section with no content |
| deep-heading | A heading deeper than H4 |

The heuristics cover English and Korean. Findings carry a block id, a block
index and an excerpt.

### Risks and Mitigation

- **Rendering is costly on a shared server.** A resvg render takes tens to
  hundreds of ms. It runs on the threadpool behind the 2-render gate, and the
  route is rate-limited. The output size is capped (2400 px wide, 4096 px
  tall), as are the embedded images, the elements drawn and the docs layout.
- **Estimated line breaks mislead.** The response is always flagged
  `approximate: true` and carries a note. Geometry (boxes, overlap,
  whitespace) is exact.
- **The native dependency is missing on a platform.** The route returns SVG
  instead and keeps working.
