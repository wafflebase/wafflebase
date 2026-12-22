/** Guide topic `editorial`: how to write content people read. */
export const EDITORIAL_GUIDE = `# Editorial

## Lead with the conclusion

- The first sentence of the document, and of each section, is its point.
  A reader who stops there still has the answer.
- Headings state the claim: "Churn fell 18% after onboarding v2", not
  "Overview", "Background" or "Results".
- Size to the ask. No filler intro, no recap, no "Key takeaways" that repeat
  the body.

## Specifics, not adjectives

- Numbers with units, names, dates: "p95 latency 340 ms (Nov 2026)", not
  "fast".
- A fact you do not have becomes a one-line open question ("Open: Q3 budget
  owner?"). Never invent a statistic, a quote or a source.
- Cite the source next to the claim, with an as-of date: "(Finance sheet,
  as of 2026-12-01)".

## Sentences and paragraphs

- Sentences under 25 words. Paragraphs of at most 3 sentences.
- One idea per paragraph; cut words that do not change the meaning.

## Pick the form by the shape of the content

| Content shape | Form |
|---|---|
| 5 or more values over time or across categories | a sheet chart (\`sheets_add_chart\`), with no duplicate table |
| items × attributes | a table |
| a flow, architecture, timeline, 2×2 or funnel | a board diagram or a slide diagram (see \`diagrams\`) |
| ordered steps | a numbered list |
| one key number | a big number (slide layout, or a short bold line) |
| a caveat, decision or risk | a callout (\`> [!WARNING]\`, see \`markdown\`) |

Never show the same number in both a table and a chart. Prose is for
reasoning; do not bury a comparison in a paragraph.

## One fact lives in one place

- A number appears once across the doc, deck and sheet of a project, or
  stays identical everywhere it appears. When you change it in one, update
  the others in the same session.
- Prefer linking to the source document over copying its table.

## Revise by rewriting

- Rewrite the section to its current state with docs_replace_text or by
  replacing its blocks. Do not add "v2 update:" or "Edit:" notes.
- If history matters, keep a short changelog appendix at the end: date,
  what changed, why.
`;
