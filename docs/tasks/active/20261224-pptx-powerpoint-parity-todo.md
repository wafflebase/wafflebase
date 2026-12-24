# Close the rendering gap between imported PPTX decks and PowerPoint

Imported decks lose formatting PowerPoint shows. The gap is measured, not
eyeballed: 13 Canva-exported decks (174 slides) were rendered by PowerPoint for
the web (PDF export) and by our importer + slide renderer, and compared pixel
by pixel with `pnpm frontend compare:pptx`. The corpus is third-party and stays
outside the repository; every finding is ported to a small synthetic fixture.

Baseline: mean difference 4.83% per slide, worst slide 82.9%.

## Plan

- [x] Comparison tool (`packages/frontend/scripts/compare-pptx.mjs`)
- [x] `xsd:boolean` spelled `true`/`false` (bold, italic, flips, `txBox`, merges)
- [x] `prst="line"` on a `<p:sp>` becomes a connector, not a filled rectangle
- [x] Picture outlines (`clip`) and positive `fillRect` insets
- [x] Gap analysis by parallel agents, one deck group each, plus an OOXML audit
- [x] Fix every confirmed root cause (list below, filled from the analysis)
- [x] Re-measure, update design docs, self-review, PR

## Root causes found

A. Text engine
- [x] A1 `lnSpc/spcPts` ignored. PowerPoint: pitch = L, first baseline = 0.75 L
      whatever the font or size (860 boxes, median error +0.5 px)
- [x] A2 trailing space counted when wrapping and when aligning
- [x] A3 words break where a run ends (`Don|ec`)
- [x] A4 no break after a hyphen
- [x] A5 Hangul breaks by word; PowerPoint breaks by syllable
- [x] A6 bullets: authored glyph dropped, list indent added on top of `marL`
- [x] A7 `scaleBlocks` does not scale letter spacing

B. Inheritance (master -> layout -> slide)
- [x] B1 placeholder frames that live only on the master
- [x] B2 list levels: bullets, indents, spacing, size
- [x] B3 default run size (18 pt) and `+mn-lt` / `+mj-lt` fonts
- [x] B4 inherited run colour, bold, italic
- [x] B5 `bodyPr` anchor, insets, autofit and their OOXML defaults
- [x] B6 master / layout decoration shapes, `showMasterSp`
- [x] B7 `bgRef` backgrounds

C. Shapes and pictures
- [x] C1 picture outline stroke
- [x] C2 `svgBlip` ignored, low-resolution PNG fallback drawn
- [x] C3 gradient strokes vanish
- [x] C4 dash patterns and caps
- [x] C5 translucent slide background not composited on white
- [x] C6 `mc:AlternateContent` vanishes
- [x] C7 tint / shade inverted
- [x] C8 flips lost inside groups
- [x] C9 flowchart preset aliases
- [x] C10 `grpFill`, `pattFill`
- [x] C11 hidden shapes and slides shown
- [x] C12 `<p:pic>` placeholder frames
- [x] C13 one upload per reference instead of per media part
- [x] C14 gradient outlines and pattern fills kept, not averaged
- [x] C15 radial and rectangular gradients, pattern slide backgrounds
- [x] C16 line ends scale with the line; open, diamond and oval ends drawn
- [x] C17 notched `stealth` heads, `path="shape"` gradients along the outline
- [x] C18 `<a:tile>` and `<a:duotone>` on shapes, cells, backgrounds and theme
      entries
- [x] C19 text and picture fill kept in one shape
- [x] C20 the fill under a translucent background picture on export
- [x] C21 `bentConnector2..5` / `curvedConnector2..5` with adjustments and turns

D. Tables and text direction
- [x] D1 table styles (`tableStyles.xml`, built-in Medium Style 2)
- [x] D2 `bodyPr` `vert` and `wrap="none"`
- [x] D3 `cap="all|small"`, and upright glyphs in `eaVert` / `wordArtVert*`
- [x] D4 list markers survive a paste into Docs (`marker.*` attributes)
- [x] D5 crop mode keeps crops that reach outside the picture
- [x] D6 gradient and pattern cell fills and borders, diagonal borders
- [x] D7 dashed cell borders
- [x] D8 `mongolianVert` / `wordArtVert` columns run left to right
- [x] D9 picture fills in cells and table styles

E. Fonts
- [x] E1 embedded fonts (`embeddedFontLst`)
- [x] E2 text widths cached before the fallback face loads

F. Masters and themes
- [x] F1 secondary masters keep their own theme, background and decoration
- [x] F2 `bgRef` / `fillRef` resolve through the theme's fill style lists
- [x] F3 a built-in layout or a new slide keeps the master's decoration
- [x] F4 export writes one master and theme per master used
- [x] F5 color transforms in document order, on roles and literals
- [x] F6 slide, layout and master background pictures on export
- [x] F7 theme picture fills behind `fillRef`
- [x] F8 `red*` / `green*` / `blue*` / `gamma` / `invGamma` color transforms

G. Paragraphs and text bodies
- [x] G1 numbering schemes, `startAt`, and counting past sub-items
- [x] G2 tab stops and `defTabSz`
- [x] G3 picture bullets, `buSzPct`, `bu*Tx`
- [x] G4 text columns, `anchorCtr`, `rot`, `upright`
- [x] G5 `dist` / `thaiDist` / `justLow`, right-to-left paragraphs and tables
- [x] G6 `lnSpcReduction`
- [x] G7 bidi word order inside left-to-right paragraphs

H. Charts
- [x] H1 horizontal bars, combinations, secondary axes, negative values,
      stacked areas, date categories, no legend
- [x] H2 colors, data labels, titles, axis scale, number formats, gridlines,
      legend position, text style
- [x] H3 doughnut, scatter, bubble, radar; 3-D kinds drawn flat
- [x] H4 PPTX export with an embedded workbook; the server preview draws charts
- [x] H6 stock and surface charts, trend lines, error bars, drop and high-low
      lines, data tables, minor gridlines, nested categories
- [x] H7 3-D charts in the view of the file; the 2014 `chartex` kinds, but for
      region maps
- [x] H9 pies of pies, unit captions, automatic histogram limits, pictures in
      fills and markers, shapes drawn over charts; pdf-lib and fontkit out of
      the editor chunk (2,144 to 975 kB)
- [ ] H8 compare `charts2.pptx` with real PowerPoint: size of the 3-D box, slant
      of right-angle axes, automatic classes, `val` or text for `cx:binSize`
- [ ] H5 compare `charts.pptx` with real PowerPoint and tune the automatic layout

I. Runs and links
- [x] I1 a face per script: `ea`, `cs`, theme script fonts
- [x] I2 Symbol, Wingdings and Webdings text to Unicode
- [x] I3 gradient, pattern and outline-only text, outline, shadow, glow
- [x] I4 links between slides, and on shapes, pictures, groups and tables
- [x] I5 live slide numbers and dates
- [x] I6 reflection, inner shadow and picture fill of text
- [x] I7 the 40 WordArt warps
- [x] I8 every underline kind with its width and color, any `baseline`
- [ ] I9 compare `text-effects.pptx` with real PowerPoint: where text lies in a
      warp follows measurements of Word

J. Graphics, picture formats and motion
- [x] J1 SmartArt from its saved drawing
- [x] J2 preview pictures of embedded objects
- [x] J3 TIFF, BMP, EMF and WMF pictures
- [x] J4 `clrChange`, `biLevel`; `hsl` and `tint` counted
- [x] J5 transitions in `mc:AlternateContent`, auto-advance
- [x] J6 click animations at PowerPoint's depth, both ways; wipe, split, float,
      zoom, spin and motion paths play
- [x] J7 comments and sections imported, edited and exported
      ([design](../../design/slides/slides-comments-sections.md))
- [x] J8 trigger sequences, hover links, end show, last viewed, custom shows
- [x] J9 effects play the behaviors of the timing tree, formulas included
- [x] J10 embedded video and sound: import, slideshow, export, CLI
- [x] J11 all `p14` and `p15` transitions and Morph
- [x] J13 sounds of transitions, links and effects; media that repeat
- [x] J14 Morph by word and by character
- [x] J15 media routes on a real store (`document-media-store.e2e-spec.ts`)
- [ ] J12 compare the look of the counted transitions with real PowerPoint
      (`interact.pptx`); no source gives their numbers

## Font and SVG gaps closed after the first review

- [x] CLI import stores embedded fonts (`POST /api/v1/workspaces/:wid/fonts`)
      and draws SVG pictures (`@resvg/resvg-js`, optional)
- [x] PPTX export embeds `meta.fonts` again; 13 corpus decks round-trip with
      identical font bytes and EOT headers
- [x] Elements pasted into another deck bring their fonts
- [x] So does text copied inside a text box, and anything pasted onto a board
      (`meta.fonts` on boards, with loading, thumbnail and export)
- [x] Embedded faces are registered under private names, so no family is refused
      or drawn in another document
- [x] The faces of the slides on screen load first; unused ones never do
- [x] The theme builder edits the master of the current slide

## Preset geometry

- [x] All 187 presets drawn from their ECMA-376 definitions, one table
      generated from the vendored XML; the hand-written builders are gone
- [x] Text boxes, connection sites, handles, icons, hit tests, picture clips
      and the MCP preview follow the same definitions at the real size
- [x] Adjustments imported and exported by name
- [x] A test evaluates the XML with a second evaluator and compares
## Effects, lines and custom geometry

- [x] Glow, soft edge, inner shadow, transformed and preset shadows, on shapes,
      pictures, text and groups
- [x] `effectRef` and the whole theme line behind `lnRef`
- [x] Compound lines, custom dashes, `algn="in"`, arrowheads on open shapes
- [x] `custGeom` guides, fill modes, `stroke="0"`, text box, even-odd holes
- [x] Canvas, server preview and PPTX round trip
- [x] Bevels, depth, contours, materials, light rigs and cameras, on shapes,
      pictures, groups and WordArt; canvas, PDF, thumbnails and server preview
- [x] Soft edges, slanted reflections and painted outlines and underlines of text
- [x] `hsl`, `clrRepl`, `fillOverlay` and `alpha*` of pictures
- [x] Compound table borders
- [x] Wireframes, `flatTx`, 3-D on lines and in table cells, blip `blur` and
      `alphaMod`, gradient, pattern and picture `fillOverlay`
- [x] Coarse bakes while a solid is resized
- [ ] Still counted: `tint`, `backdrop`, a dash on `uLn`, wireframes of lines,
      cells and text, shadows with a perspective
- [x] Compound lines and effects of connectors
- [x] Glued connector ends exported and kept on a round trip, freeform and
      clipped-picture sites included
- [x] `flowChartProcess` / `Decision` / `AlternateProcess` keep their names
- [x] The text edit box follows the flips of its groups
- [ ] Open a deck glued by PowerPoint itself, to confirm the site numbers and
      the side the thick line of a `thickThin` connector is on

## Vector pictures, SmartArt and objects

- [x] EMF regions, raster operations, patterns, gradients, text layout; EMF+; PICT
- [x] TIFF with fax and JPEG compression
- [x] SmartArt laid out from its definition when its shapes were not saved
- [x] SmartArt `ruleLst` and curved connectors; the rest counted
- [x] Every mapped symbol drawn on canvas and in the server preview
- [x] Embedded objects kept through export, up to 256 KB each
- [x] MTX and XOR embedded fonts, the rest of the symbol fonts, all layout types
- [ ] Compare SmartArt laid out by us with the same file in PowerPoint
