/** Guide topic `diagrams`: flows, architectures, timelines, 2×2s. */
export const DIAGRAMS_GUIDE = `# Diagrams

Draw a diagram on a board (topic \`boards\`) or a slide (topic \`slides\`)
when the content is a flow, an architecture, a timeline, a 2×2 or a funnel.

## Depict the mechanism, not its name

- Show what happens: the parts, what moves between them, in what order.
  "Sync engine" in a box teaches nothing; "Client → change log → server
  merge → broadcast" does.
- Label each arrow with its verb and, when it matters, its rate or trigger:
  "polls every 15 s", "writes on save", "fans out to N subscribers".
- Name boxes with the concrete thing: "Postgres (documents)", not "DB".

## One figure, one claim

- Each diagram answers one question. Give it a title or caption that states
  the claim: "Edits reach other editors in one round trip".
- Leave out parts that do not serve that claim. Split a crowded diagram
  into two.

## Structure

- Groups and lanes: sections or frames, named (who owns it, which tier).
- Flow: connectors, one direction per diagram (left→right or
  top→bottom). Avoid crossing lines; reorder boxes instead.
- Timeline: one horizontal axis, evenly spaced, dates as labels.
- 2×2: label both axes with their direction ("low → high effort"), name
  each quadrant.
- Funnel: stages top to bottom with the count and the drop-off at each.

## Style

- Align every box to a grid; equal sizes for peers, equal gaps.
- At most 3 colours, each meaning one thing; a legend if not obvious.
- Text in boxes: a few words, no sentences; detail goes in the caption.

## Check

\`render_preview\` the board or slide. Check that every arrow has a label
or an obvious meaning, nothing overlaps, and the title states the claim.
`;
