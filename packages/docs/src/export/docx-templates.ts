/**
 * Static OOXML boilerplate templates for .docx export.
 */
import type { BlockStyle } from '../model/types.js';

/** The style of a `TABLE_SPACER`, by which the importer knows it from a low line of the author's. */
export const TABLE_SPACER_STYLE_ID = 'WafflebaseTableSpacer';

export const CONTENT_TYPES = (extras: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Default Extension="gif" ContentType="image/gif"/>
  <Default Extension="webp" ContentType="image/webp"/>
  <Default Extension="bmp" ContentType="image/bmp"/>
  <Default Extension="bin" ContentType="application/octet-stream"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
${extras}</Types>`;

export const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

/**
 * `word/styles.xml`.
 *
 * `ListParagraph` exists for one reason: to give exported list items a
 * paragraph style **distinct from body paragraphs**, which is the precondition
 * for `<w:contextualSpacing/>` to mean what the editor paints. ECMA-376
 * §17.3.1.9 scopes that element to paragraphs "of the same style" — so with
 * every `<w:p>` in the file unstyled (i.e. `Normal`), a list item's
 * `<w:contextualSpacing/>` suppresses its space-after against the *plain
 * paragraph that follows the list* as well as against the next bullet. The
 * editor's own rule zeroes the gap only between adjacent `list-item` blocks, so
 * without this style the two disagree: 8 px on screen, 0 in Word.
 *
 * It is written out explicitly rather than left to Word's latent built-ins for
 * two reasons. Word would resolve the built-in `List Paragraph` from its own
 * gallery and apply its `w:ind w:left="720"`, indenting exported items by half
 * an inch that the editor never painted; and consumers with no built-in gallery
 * (LibreOffice, Google Docs, this package's own importer) would resolve the
 * dangling `w:val` to the default style, which is exactly the collision the
 * style exists to avoid. `basedOn="Normal"` with nothing but
 * `<w:contextualSpacing/>` therefore makes the style a pure *identity* — it
 * changes no metric, it only lets Word tell a bullet from a paragraph.
 *
 * (Word's UI writes `<w:contextualSpacing/>` onto the paragraph; this package
 * emits it in both places. Belt and braces: direct paragraph formatting is what
 * Word round-trips through its own checkbox, and the style-level copy is what a
 * consumer that ignores direct formatting still sees.)
 *
 * Child order inside `w:style` follows `CT_Style`'s sequence — name, basedOn,
 * qFormat, pPr — because unlike `w:pPr` this part has no legacy tolerance
 * established by files this exporter already shipped.
 */
/** Word controls widows where nothing says so; the editor only where a paragraph does. */
export const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Normal" w:default="1">
    <w:name w:val="Normal"/>
    <w:pPr><w:widowControl w:val="0"/></w:pPr>
    <w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="22"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="ListParagraph">
    <w:name w:val="List Paragraph"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:contextualSpacing/></w:pPr>
  </w:style>
  <w:style w:type="paragraph" w:customStyle="1" w:styleId="${TABLE_SPACER_STYLE_ID}">
    <w:name w:val="Table Spacer"/>
    <w:basedOn w:val="Normal"/>
    <w:semiHidden/>
  </w:style>
</w:styles>`;

/**
 * The `w:styleId` exported list items carry. Shared with `docx-style-map.ts`
 * (which writes the `<w:pStyle w:val>`) so the reference and the definition
 * cannot drift apart — a `pStyle` naming a style `styles.xml` does not define
 * silently resolves to the default style, which reinstates the very bug
 * `ListParagraph` was added to fix and would show up as nothing at all in the
 * emitted XML.
 */
export const LIST_PARAGRAPH_STYLE_ID = 'ListParagraph';

/** Its line: 1 pt, which is as low as Word has them. */
export const TABLE_SPACER_TWIPS = 20;

const lowLine = (beforeTwips: number) => `<w:spacing w:before="${beforeTwips}" w:after="0" w:line="${TABLE_SPACER_TWIPS}" w:lineRule="exact"/>`;

/** The spacing of a paragraph that is there for the file and not to be seen. */
export const LOW_LINE = lowLine(0);

/**
 * The paragraph between two tables, which Word would join to one, and after a
 * table that ends a cell, a header or a note, where Word wants one, with
 * `beforeTwips` above it. The importer takes it out again (`withoutTableSpacers`).
 */
export const TABLE_SPACER = (beforeTwips = 0, keepNext = false) =>
  `<w:p><w:pPr><w:pStyle w:val="${TABLE_SPACER_STYLE_ID}"/>${keepNext ? '<w:keepNext/>' : ''}${lowLine(beforeTwips)}<w:rPr><w:sz w:val="2"/><w:szCs w:val="2"/></w:rPr></w:pPr></w:p>`;

export const DOC_RELS = (extras: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
${extras}</Relationships>`;

/** How the text of a document that came from Word is spaced (see `BlockStyle`), and whether a hanging indent is no tab stop. */
export type SpacingFlags = Pick<BlockStyle, 'halfEmSpaces' | 'shrinkSpaces'> & { noHangingStop?: boolean };

const COMPAT = ({ halfEmSpaces, shrinkSpaces, noHangingStop }: SpacingFlags) => (halfEmSpaces || shrinkSpaces || noHangingStop ? `<w:compat>${
  noHangingStop ? '<w:noTabHangInd/>' : ''}${
  halfEmSpaces ? '<w:balanceSingleByteDoubleByteWidth/>' : ''}${
  shrinkSpaces ? '<w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>' : ''}</w:compat>` : '');

/** `word/settings.xml`, in the order of the schema. */
export const SETTINGS = (defaultTabTwips: number | undefined, evenPages: boolean, spacing: SpacingFlags) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${
  defaultTabTwips === undefined ? '' : `<w:defaultTabStop w:val="${defaultTabTwips}"/>`}${
  evenPages ? '<w:evenAndOddHeaders/>' : ''}${COMPAT(spacing)}</w:settings>`;
