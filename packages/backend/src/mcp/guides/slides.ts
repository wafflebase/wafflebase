/** Guide topic `slides`: building a deck. */
export const SLIDES_GUIDE = `# Slides

## Storyline first

- Write every slide title before building anything. Read the titles alone:
  they must tell the whole story.
- Titles are full-sentence claims in one grammar: "Checkout drop-off
  halved in Q3", not "Q3 results".
- One idea per slide. Two ideas → two slides.

## Build each slide in one call

- Prefer \`slides_build\`: one call per slide, with the layout and its
  placeholders filled by role (title, body, image, table, big number,
  quote). Check layouts with \`slides_list_layouts\`.
- Use layouts over free placement (\`slides_add_element\`); free elements
  drift out of alignment across slides.
- Tables are real tables (\`slides_add_table\`), never text boxes padded
  with blank lines.
- Speaker notes (\`slides_set_notes\`) carry detail the slide leaves out.
- Slide text is the docs Markdown, one line per paragraph (topic
  \`markdown\`, "In slide text").

## Replace bullet walls

More than 4 bullets, or bullets of full sentences, means the slide needs a
different form:
- comparison → table or 2–3 cards;
- one key number → big number with a one-line caption;
- a flow or architecture → diagram (topic \`diagrams\`);
- a voice of the customer → quote with attribution;
- evidence → image or chart, with the title stating what it shows.

## Type and space

- A type scale of 4–5 sizes, used everywhere: e.g. 72 big number, 48
  title, 32 subtitle, 24 body, 18 caption. Nothing below 18 (at 1920 wide).
- Vertical budget: if content does not fit, split the slide. Never shrink
  type or spacing to make it fit.
- Repeated elements (title, logo, page number, source line) stay in exactly
  the same place on every slide.
- Align to a grid; consistent margins (e.g. 96 px) on all sides.

## Palette

One dark, one light, 1–2 accents. Text contrast at least 4.5:1. Use the
accent for the one thing to notice on each slide, not for decoration.

## Leave out

Emoji icons, numbered "01 / 02" eyebrows, accent bars on every card,
gradients, slogans, clip art, "Thank you" and "Questions?" slides,
agenda slides for short decks.

## Finish

1. \`slides_lint\` and fix every finding.
2. \`render_preview\` of every slide. Look for overflow, crowding,
   misalignment, low contrast and fake tables.
3. Fix, then render once more.
`;
