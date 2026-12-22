/** Guide topic `boards`: drawing on a board. */
export const BOARDS_GUIDE = `# Boards

A board is an infinite canvas of stickies, shapes, text, sections and
connectors. Read \`diagrams\` too when the board shows a flow or structure.

## Plan the layout

- Decide the one claim the board makes and write it as a title text at the
  top-left.
- Sketch the groups first: each group or lane is a section (frame) with a
  name. Lay sections out on a grid, left to right or top to bottom in
  reading order.
- Pick a grid unit (e.g. 40 px) and snap every x, y, width and height to
  it. Keep equal gaps between items in a group.

## Build

- Sections for groups and lanes (\`board_add_sections\`).
- Stickies for ideas, votes and short notes (\`board_add_stickies\`); one
  idea per sticky, a few words each.
- Shapes for diagram boxes (\`board_add_shapes\`) and free text for
  titles, labels and legends (\`board_add_text\`).
- Connectors for flow and dependency (\`board_add_connectors\`), with a
  label when the relation is not obvious. Never write "→" inside a sticky to
  fake an arrow.
- Colour by meaning (one colour per category or status) and say what each
  colour means in a small legend.

## Fix and rearrange

- \`read_document\` returns element ids and frames.
- Move, resize or recolour misplaced elements with
  \`board_update_elements\`, and remove strays with
  \`board_delete_elements\`, instead of adding duplicates.

## Check

\`render_preview\` of the board, or of one section: look for overlaps,
crossing connectors, unreadable text and uneven spacing. Fix, then render
once more.
`;
