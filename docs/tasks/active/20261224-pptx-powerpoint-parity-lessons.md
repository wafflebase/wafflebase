# Lessons: PPTX parity with PowerPoint

- Compare with PowerPoint's rendering, not the authoring tool's. Canva's own
  PDF differs from PowerPoint's rendering of Canva's PPTX (text sits lower), so
  it would have scored us against a loss that is not ours.
- PowerPoint for the web's *PDF export* honours embedded fonts; its editing
  canvas does not. The PDF names the face "Calibri" but draws the embedded one:
  judge by the pixels, not by `pdffonts`.
- Score every slide against the reference and rank by it. The worst slides each
  named one root cause (a dropped font, an SVG fill, a clip); reading decks one
  by one did not.
- Canva decks put everything on the slide, so a perfect score on them says
  nothing about master/layout inheritance or table styles. Those needed
  synthetic Office-style decks and a look at the pixels.
- `spcPct` counts single lines (1.2 em), not ems. Only the absent case had been
  converted, so explicit 90% came in 17% tight.
- Fonts with a deep descent sit higher under exact spacing: the baseline rises by
  the descent share beyond 25% of the font height. Found by plotting the offset
  per font, after one constant fitted most decks but not two of them.
- PowerPoint for the web's PDF ignores GPOS kerning although the decks ask for
  it. We kern, as the files say; a few titles differ in width for that reason.
- When two branches both supply defaults to one parser, write down the order.
  Merging table styles with master inheritance silently put the presentation
  defaults above the table style until a test pinned it.
- A piped or backgrounded `git commit` reports the last command's status. Check
  `git log`, not the exit code, before saying a commit passed its hook.
- Text drawn differently from what is stored belongs in one place that both
  measuring and painting call. Upper-casing in the painter alone would have
  passed every paint test and put the caret in the wrong place after `ß`.
- A font scan for PDF export must see the drawn text too: `ÿ` is Latin-1, its
  capital is not, and the missing face only fails at export time.
- `tint` and `shade` work in linear light. Office's own defaults prove it:
  accent `#4472C4` at `shade 50000` is the `#2F528F` outline of every default
  shape, and white at `shade 50000` is Excel's `#BCBCBC` text box border.
- To add a richer value where old clients read a simple one, hang it off the
  simple value (`color.paint`) instead of adding a `kind`: old readers degrade
  to the average, and an old writer cannot leave the two out of step.
- Render a paint at several scales before calling it done. A canvas pattern
  looked right at 100% and turned into a different, coarser one at 34%.

- `document.fonts` fires `loadingdone` when nothing is loading any more, not per
  font. Measured in Chromium: a face ready after 0.1 s was announced after 1.6 s
  because another was slow. Announce each face yourself.
- Laid-out blocks are not document content. Copying them put layout-only font
  names (and, before that, autofit-scaled sizes) on the clipboard.

## Self-review rounds

- Round 1 blocked on two: `ImageService.putFont` had no test (added), and a
  peer-written font family the browser refuses threw out of the editor mount
  (that font is now skipped).
- An independent read of fonts and persistence found two more. A deck font named
  "Inter" would have redrawn the app's own menus, because script-registered
  faces are page-wide: the UI families are now refused. Layout decoration, which
  this branch is the first to paint, had no guard for malformed stored entries.
- Round 2 blocked on one: the high-volume log filter matched the query string,
  so `?x=/fonts` hid a mutation from the audit log. It now reads the path only.
  Its non-blocking list held real defects too, so read it: fonts now live under
  their own storage prefix (the public route could reach uploaded documents),
  table edges agree on one border, and a word next to an empty image is safe.
- Round 3, the last allowed, blocked on two: `postFont` had no test, and board
  export kept the new font hold. Both fixed, with the behaviour defects from its
  minor list. A real MinIO round
  trip confirmed upload, serving and the storage prefix.
- `tsc --noEmit` in the backend reads slides' source, `nest build` read its
  browser typings: a Node-only export passed one and broke the other. Run
  `pnpm backend build` after adding an export the backend uses.
- A rasterizer is not a browser `<img>`: resvg opened a local file named by an
  `<image>` in a test. Check what a library loads before giving it untrusted
  input, and pass it the tree that was checked, not the original text.
- Round 4 (`--force`, because the branch had grown by a third since round 3):
  blocked on `wrapEot` reading past the file through a second OS/2 record, and
  on the untested `masters[*].staticElements` walk. Both fixed. Two checks that
  each accept "a valid table" can still disagree on *which* one; refuse the
  ambiguous file instead. Also fixed from the non-blocking list: SVG slide
  backgrounds, a workspace slug that muted its audit log, a leaked line width,
  filter count in CLI SVGs. Its claim that `POST /fonts` and the new report
  counters do not exist was wrong; both are in the branch.
- `YorkieSlidesStore` also runs in Node, in the Yorkie integration tests, which
  resolve `@wafflebase/slides` to `node.ts`. An export the store needs goes in
  both entries; only the CI integration lane catches a missing one.
- A tile's size depends on the file's density, which only import and export can
  read. Storing the resolved size, not `sx`/`sy`, kept every renderer free of
  it, the server preview included.

## Shapes, colours and vertical text

- Stacked translucent copies add up. To paint a gradient as nested outlines,
  paint opaque greys first and map them through the stops afterwards.
- Reversing columns by mirroring only `y` kept every "next line" and offset
  lookup working; only code that compares `y` or steps by pixels had to change.
- A ratio is a bad thing to store against a box that can be one point wide. Keep
  the box it was measured in next to it, and what lies outside becomes a length.
- "Is this still sensible?" is better answered on read than stored on write when
  shapes move one at a time inside a batch: the half-moved state looks broken.

## Charts

- A chart has hundreds of formatting values. One JSON string beside the fields
  old clients read keeps the Yorkie node count flat and gives "no string" the
  clear meaning "draw as before".
- One layout that returns paths and texts, painted by thin canvas and SVG
  adapters, gave the server preview charts almost for free and made geometry
  testable without a canvas.
- `Number.prototype.toFixed` rounds the binary neighbor: 1.005 shows as 1.00
  where Excel shows 1.01. Round the decimal digits instead.
- A published schema can disagree with the files: [MS-ODRAWXML] has `cx:binSize`
  as text, other exporters write `val`. Read both, and check a second source
  before writing.
- `flatMap` over a reader that returns arrays flattens them: nested category
  levels vanished in a `list()` helper that had only read objects before. The
  round trip of a synthetic deck found it; the type checker could not.

## Runs, links and fields

- Ask the painter where a link is instead of computing it again: painting into a
  context that records its transform handled turned boxes, groups, tables and
  vertical text with no geometry of its own.
- Code that walks stored elements needs the painter's tolerance. The live-field
  walk ran before the painter's guards, and one element without `data` broke the
  whole server preview.
- An edit box that shows computed text must take it back on commit. Otherwise
  opening and closing a slide number writes to the document.

## Graphics and motion

- An importer and exporter that share a mistake pass every round-trip test. Our
  two-level click trees did; only a file shaped like PowerPoint's shows it.
- A fallback for a missing reference ("the only drawing on the slide") must also
  check that only one thing asks. Two diagrams, one drawing: the second borrowed
  the first's. A rendered deck showed it; the unit test had a single diagram.
- `import/` may use `view/canvas/shapes/*` data but not `shape-renderer`: that
  pulls the browser text renderer into the Node entry. Backend `tsc` caught it.
- Test decoders against another implementation (Pillow) and real files. The
  real EMF icons had alpha behind a mask header no synthetic file of ours had.

## Preset geometry

- `arcTo` angles are ray angles, and a path's own `w` / `h` scales it after
  its arcs are worked out. `cloud` closes only when both are right, so it is
  the shape to test an evaluator with.
- Vendored reference data has defects too. Closed outlines, sites on the
  outline and symmetric twins (`upArrow` against `downArrow`) found four.
- Inverting a handle by hand per shape is what drifted. Searching for the value
  that brings the handle to the pointer needs no inverse.

## Effects, lines and custom geometry

- To widen a silhouette, blur it and make it opaque again. Smearing it in steps
  adds up partly covered pixels and grows by one pixel per step.
- A blurred copy of what surrounds a shape needs the canvas to reach as far
  beyond the shape as the blur does, or the edge of the canvas shows.
- resvg refuses a drawing whose `<use>` references nest and double. Bound the
  nesting, not only the count.
- Even-odd filling was checked against PowerPoint's own pictures: five slides
  of one deck came closer, none moved away.

## Connectors and round trips

- Two "group transform" helpers disagreed on flips, one for painting and one for
  hit tests and editing. A test that compares where text paints with where its
  edit box sits found it for every turn and flip at once.
- Resolve references between shapes after the tree is built. Ids assigned ahead
  of parsing point at shapes that are then skipped.
- `strokePasses` clips to the inside of an outline. An open line has no inside:
  the same clip gave a `thickThin` line nothing to draw.
- Both Yorkie stores list a connector's and a group's fields one by one. A new
  field needs a store test, or it is lost on the first read. Group effects were.

## Text effects and WordArt

- Triangles of a mesh meet without a seam when added up (`lighter`) on an empty
  layer. Where the mesh lies on itself that adds up colors, so split it there.
- A bitmap shrunk one way and kept the other is blurred both ways. Paint the
  flat text at the proportions it ends up with.
- resvg applies `textLength` only on the element that holds the text, and only
  right for the first piece of a `<text>`. Its underline always has the paint
  of the glyphs.
- A copy of a line per run with an effect is quadratic. Make one per distinct
  effect, and still cap them: every run may have its own.

## 3-D

- ECMA-376 only names light rigs and materials; [MS-OI29500] has their numbers.
  Look there before calling something unspecified.
- The light turned the wrong way for a rig with a rotation, and no test noticed:
  the tests had been written from the code. Sides of the reference pictures
  settled it. Compare pictures by number, over all of them, and search the
  settings nobody wrote down (here a rig turned by 50°) before blaming the code.
- A line one device pixel wide is heavy in a thumbnail and thin in a PDF. Sizes
  belong in slide pixels.
- A canvas does not blur by less than about a pixel, so a soft edge vanished in
  thumbnails. Rendering one next to the slide showed it at once.
- Validate what the exporter writes against the schema too, not only the input.
- An array per sample made a bake four times slower than the arithmetic in it.
- `screen` is not `lighter`: SVG has no additive blend mode, so highlights in the
  preview were darker than on the canvas until divided by what is left to white.
  Compare pixels of the two, not impressions.
- jest takes ten times as long as the built server for the same preview. Measure
  a bundle, by CPU time when the machine is busy.

## Checks and budgets

- The editor chunk went over its cap, and the guess that PPTX code filled it was
  wrong. A listing of what is in the chunk took minutes; the guess cost a
  refactor that changed nothing.
- Measure a slow path on `main` too, and with the fonts a server has. A preview
  of 1000 plain runs already took 15 s on `main`, but on a Mac only: with
  Pretendard alone it is 0.7 s. resvg looks through every system font.
- Two lanes fixed the same bug in different words more than once. After a merge,
  look for two helpers that do one thing, not only for conflict markers.
- Look at what a chunk holds before splitting your own code out of it. More than
  half of `slides-editor-engine` was pdf-lib and fontkit: the callers imported
  `@wafflebase/docs` dynamically, but its entry re-exports `PdfExporter`, and
  every editor imports that entry.

## Slideshow

- Test an import option through its real caller. `uploadMedia` was handed on in
  two of three places; the unit tests set it on the last one and passed, and the
  CLI test found it.
- A stubbed `crypto.randomUUID` that differs only at its end gives every element
  the same id: `generateId` keeps the start. Every shape then moved at once.
- Never key what is known of an XML element by the element: the properties of runs
  are merged into copies. Sounds on text were lost that way; those on shapes were not.
- A counter that two parsers bump for one lost thing reports it twice. Say in
  the second which ones the first has counted.
- A hidden `<video>` needs `crossOrigin`, or the canvas it is drawn on can no
  longer be read back, and it sends the session cookie but cannot renew it.

## Vector pictures and SmartArt

- Look at the render of a synthetic deck early. The tests of SmartArt passed
  while a word was split in a circle and an adjusted shape was fitted by its
  default text box.
- A decoder and an encoder written by one person agree on the same mistake.
  Check a decoder against files from another program (here libtiff).
- A character mapped to Unicode is not yet a character drawn. Check the target
  code points against the `cmap`s of the fonts we serve, and render all of them.
- A box in an offline render is what a reader without the font sees. Do not
  excuse it.
- What a layout engine guesses must be counted, not only written in a doc.

## Reviews

- To show that a test catches a bug, run it on the code before the fix and see it
  fail. A pathspec that matches nothing (`packages/*/src`) copied no old file, so
  every test "ran on the old code" and passed. Check what the check ran on.
- Bound work, not size. Files of 2 to 9 kB compressed cost minutes or gigabytes
  because many records named the same bytes: TIFF strips, EMF text, EMF+ paths.
- Compare two exports of a round trip, and what an older reader needs too. Notes
  without a notes master read back fine here.
- What can be lost on export needs a message, as on import.
