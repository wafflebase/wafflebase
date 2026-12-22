/**
 * Guide topic `markdown`: the extended Markdown docs_insert_markdown accepts,
 * and how slide text (`format: "markdown"`) fits it to a text box.
 */
export const MARKDOWN_GUIDE = `# Extended Markdown for docs

\`docs_insert_markdown\` takes CommonMark (headings, lists, links,
\`**bold**\`, \`*italic*\`, \`---\`), GFM tables and \`~~strikethrough~~\`,
\`<!-- pagebreak -->\`, and the extensions below. Raw HTML is inserted as
literal text.

## Title and subtitle

\`\`\`
# Q1 launch plan {.title}
## Ship checkout v2 to all regions by 31 March {.subtitle}
\`\`\`

## Alignment

Add \` {align=left|center|right|justify}\` at the end of a paragraph or
heading line:

\`\`\`
Draft for review, not for distribution. {align=center}
\`\`\`

## Inline colour

\`[text]{color=#hex}\` for the text colour, \`[text]{bg=#hex}\` for a
highlight, or both:

\`\`\`
Status: [At risk]{color=#A93F48} · [Needs owner]{bg=#FFF4D6}
[Inverted]{color=#FFFFFF bg=#1F2933}
\`\`\`

Use colour for meaning (status, emphasis), sparingly; not for decoration.

## Callouts

GitHub alert syntax. The first line names the kind; the body follows:

\`\`\`
> [!NOTE]
> Prices exclude VAT.

> [!TIP]
> Filter the sheet by region to compare.

> [!IMPORTANT]
> Decision: we ship EU first (agreed 2026-12-10).

> [!WARNING]
> Payment provider migration has no rollback plan yet.

> [!CAUTION]
> Deleting a workspace removes its documents for everyone.
\`\`\`

## Images

\`![alt text](url "640x360")\`: url comes from \`upload_image\` (a
Wafflebase image URL). The quoted title is the display size in px,
width×height, and is optional; without it the server picks a size and
keeps the aspect when it can read the image. Always write real alt text.

\`\`\`
![Signup funnel, Nov 2026: 41% drop at email step](/api/v1/workspaces/ws/images/img-1 "640x360")
\`\`\`

## Quotes and code

A plain \`> text\` blockquote stays a styled quote; a fenced code block
stays a code block (with its language):

\`\`\`\`
> "We lose most users before they see the product." (Support lead)

\`\`\`sql
SELECT count(*) FROM signups;
\`\`\`
\`\`\`\`

## Tables

GFM pipe tables. Keep cells short (about 25 words at most); the header row
names each column, with units ("Cost (USD/mo)").

## In slide text

Slide text with \`format: "markdown"\` (the default in \`slides_build\`)
is the same dialect, fitted to a text box:

- Each line is its own paragraph; blank lines only separate. (In
  \`docs_insert_markdown\` a single newline joins the lines, as in
  CommonMark.)
- Nest a list item by indenting it to its parent's text: 2 spaces under
  \`- \`, 3 under \`1. \`.
- Headings, \`{.title}\` and \`{.subtitle}\` become bold lines; the
  placeholder sets the size.
- Callouts and code blocks keep their lines but lose the box; a table
  becomes one line per row, cells joined by \` | \`. Use
  \`slides_add_table\` for a real table.
- Rules and page breaks are dropped; images stay linked alt text.
`;
