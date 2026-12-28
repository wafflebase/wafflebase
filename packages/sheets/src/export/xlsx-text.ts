export const XmlHeader =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const Entities: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
};

/**
 * Escape text for XML content or a double-quoted attribute, dropping what XML
 * 1.0 cannot hold at all: most control characters, U+FFFE/U+FFFF and halves
 * of a surrogate pair.
 */
export function escapeXml(text: string): string {
  return (
    text
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
      .replace(
        /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,
        '',
      )
      .replace(/[&<>"]/g, (char) => Entities[char])
  );
}

/**
 * Text of a string cell. Excel decodes `_x0041_` in one as `A`, so text that
 * happens to look like that has its first underscore encoded.
 */
export function escapeCellText(text: string): string {
  return escapeXml(
    text.replace(/\r\n?/g, '\n').replace(/_(?=x[0-9a-f]{4}_)/gi, '_x005F_'),
  );
}
