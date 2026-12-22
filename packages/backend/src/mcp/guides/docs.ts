/** Guide topic `docs`: writing a docs document. */
export const DOCS_GUIDE = `# Docs

## Plan before you write

Write the outline first, in your reply or your head:
- title and a one-sentence lead that states the conclusion;
- sections, each with a heading that states its claim (see \`editorial\`);
- for each section, its planned visual: table, image, chart from a sheet,
  callout, numbered list, or plain prose.

## Write a new document whole

- \`create_document\` (type doc), or \`create_from_template\` when a
  template fits (\`list_templates\`).
- Insert the whole document in one, or a few large,
  \`docs_insert_markdown\` calls (position "end"). Do not build it one
  paragraph per call.
- Use the extended Markdown (topic \`markdown\`): \`# Title {.title}\`,
  callouts, colour, alignment, images.

## Visuals

- Images: \`upload_image\` returns a \`url\`; place it with
  \`![Checkout funnel, Nov 2026](url "640x360")\`. The title is the display
  size in px; omit it to keep the image's own aspect.
- Callouts for decisions, risks and caveats:
  \`> [!IMPORTANT]\` for a decision, \`> [!WARNING]\` for a risk.
- Tables for items × attributes. Keep each cell short (about 25 words at
  most); longer content belongs in a list under a heading.
- Series of 5+ values: put the data in a sheet with a chart and link it,
  rather than a long table in the doc.
- A number appears in a table or a chart, never both.

## Editing an existing document

- Others may be editing: change only what you must. Use
  \`docs_list_blocks\` for block ids, \`docs_insert_markdown\` with
  after_block_id, \`docs_delete_block\`, \`docs_replace_text\`.
- \`docs_replace_text\` matches plain text exactly. Markdown markup
  (\`**\`, \`|\` table pipes, list markers, \`#\`) is not part of the text;
  copy the words from \`docs_list_blocks\`.
- Revise by rewriting a section to its current state, never by appending
  "Update:" notes. Call \`snapshot_document\` before a large rewrite.

## Finish

1. \`docs_lint\`: fix a missing lead sentence, bullet walls, paragraph-long
   table cells, appended change notes and empty sections.
2. \`render_preview\` of the first pages: check hierarchy, spacing and that
   images and tables read well. Fix, then check once more.
`;
