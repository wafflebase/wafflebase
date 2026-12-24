# Vendored reference data

## `presetShapeDefinitions.xml`

The ECMA-376 (ISO/IEC 29500) DrawingML **preset shape geometry** table — the
canonical definitions of every built-in autoshape: adjustments, guides, paths,
text `<rect>`, connection sites and handles.

- **Source:** the copy vendored by [docx4j](https://github.com/plutext/docx4j)
  (`org/docx4j/model/shapes/presetShapeDefinitions.xml`), itself derived from
  the ECMA-376 specification's `presetShapeDefinitions.xml`.
- **Licence:** docx4j is distributed under the Apache License 2.0, as this
  repository is.
- **Used by:** `gen-preset-shapes.mjs`, which writes
  `src/view/canvas/shapes/preset-shapes.generated.ts`, what every preset shape
  is drawn from.
- **Do not hand-edit.** It is upstream reference data; run
  `pnpm slides gen:shapes` if this file is updated.

Defects of this copy, repaired by the generator: `leftArrow` references an
undefined guide (`dy` for `dy1`); `upArrow` has the guides, sites and text
rectangle of `upDownArrow`; the handles of `star24` and `star32` go to `ssd2`
where the adjustment ends at 50000. It also has CRLF line endings and a second
`upDownArrow` in a comment.

## `presetTextWarpDefinitions.xml`

The ECMA-376 (ISO/IEC 29500) DrawingML **preset text warp** table
(`ST_TextShapeType`): the guides and the paths WordArt text is bent between.

- **Source:** [docx4j](https://github.com/plutext/docx4j), as above:
  `docx4j-core/src/main/resources/org/docx4j/model/shapes/presetTextWarpDefinitions.xml`,
  last changed there in commit `752e200eb86e72e78f366484e83bae69443a3d7c`,
  itself derived from the ECMA-376 specification's file of that name. Copied
  unchanged.
- **Licence:** Apache License 2.0, as above.
- **Used by:** `gen-preset-shapes.mjs`, which writes
  `src/view/canvas/shapes/preset-text-warps.generated.ts`.
- **Do not hand-edit**; run `pnpm slides gen:shapes` if this file is updated.

It has 40 of the 41 schema values: `textNoShape`, no warp, has no definition.
How text is laid between the paths is not part of it; `text-warp.ts` says where
that comes from.
