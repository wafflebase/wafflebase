/**
 * `<p:embeddedFontLst>`: the counterpart of `import/pptx/embedded-fonts.ts`.
 *
 * Each face of `meta.fonts` the deck uses becomes a `ppt/fonts/fontN.fntdata`
 * part, an uncompressed EOT v2.2 container (the form PowerPoint reads and
 * Canva writes) around the untouched font file.
 */
import { deckFontsFor, normalizeDeckFonts, type DeckFont } from '../../model/deck-fonts.js';
import { collectFontFamilies } from '../../model/font-usage.js';
import type { SlidesDocument } from '../../model/presentation.js';
import { inspectSfnt, isEmbeddableFsType } from '../../model/sfnt.js';
import type { ExportPptxOptions } from './index.js';
import { REL_TYPES } from './templates.js';
import { escapeXmlAttr } from './xml.js';
import type { PptxWriter } from './zip.js';

/** In schema order. */
const SLOTS = ['regular', 'bold', 'italic', 'boldItalic'] as const;
type Slot = (typeof SLOTS)[number];

/**
 * Add the deck's embedded fonts to `writer` and return the list element, or
 * '' when there is none. A font that cannot be fetched or may not be embedded
 * goes to `onFontError` and is left out.
 */
export async function embedFonts(
  deck: SlidesDocument,
  writer: PptxWriter,
  { fetchFont, onFontError }: Pick<ExportPptxOptions, 'fetchFont' | 'onFontError'>,
): Promise<string> {
  if (!fetchFont) return '';
  // Normalized here too: only `/fonts/<id>` paths may ever be fetched.
  const fonts = deckFontsFor(normalizeDeckFonts(deck.meta.fonts), collectFontFamilies(deck));

  const files = new Map<string, Promise<Uint8Array | undefined>>();
  for (const { src } of fonts) {
    if (files.has(src)) continue;
    // Inside an async function, so a synchronous throw is caught as well.
    const file = (async () => fetchFont(src))().catch((error: unknown) => {
      onFontError?.(src, error);
      return undefined;
    });
    files.set(src, file);
  }

  const families = new Map<string, DeckFont[]>();
  for (const font of fonts) {
    const key = font.family.toLowerCase();
    families.set(key, [...(families.get(key) ?? []), font]);
  }

  const rIds = new Map<string, string | undefined>();
  let list = '';
  for (const faces of families.values()) {
    const { family } = faces[0];
    const slots = new Map<Slot, string>();
    for (const face of faces) {
      const bytes = await files.get(face.src);
      if (!bytes) continue;
      const slot = slotOf(face, faces, bytes);
      if (!rIds.has(face.src)) {
        const eot = wrapEot(bytes, family, STYLE_NAMES[slot]);
        if (!eot) onFontError?.(face.src, new Error('not a font that permits embedding'));
        rIds.set(
          face.src,
          eot
            ? writer.addRel('ppt/presentation.xml', REL_TYPES.font, writer.addFont(eot))
            : undefined,
        );
      }
      const rId = rIds.get(face.src);
      if (rId) slots.set(slot, rId);
    }
    if (slots.size === 0) continue;
    const refs = SLOTS.map((slot) => {
      const rId = slots.get(slot);
      return rId ? `<p:${slot} r:id="${rId}"/>` : '';
    }).join('');
    list += `<p:embeddedFont><p:font typeface="${escapeXmlAttr(family)}"/>${refs}</p:embeddedFont>`;
  }
  return list && `<p:embeddedFontLst>${list}</p:embeddedFontLst>`;
}

const STYLE_NAMES: Record<Slot, string> = {
  regular: 'Regular',
  bold: 'Bold',
  italic: 'Italic',
  boldItalic: 'Bold Italic',
};

/**
 * The part a face belongs in. A range (`1 1000`) marks a family that is
 * itself a weight, which PowerPoint keeps in the regular part; so is a
 * slanted face that is the only one of its family.
 */
function slotOf(face: DeckFont, faces: DeckFont[], bytes: Uint8Array): Slot {
  const bold = /^\d+$/.test(face.weight ?? '') && Number(face.weight) >= 600;
  if (face.style !== 'italic') return bold ? 'bold' : 'regular';
  if (bold) return 'boldItalic';
  return faces.length === 1 && inspectSfnt(bytes)?.italic ? 'regular' : 'italic';
}

const EOT_VERSION = 0x00020002;
const EOT_MAGIC = 0x504c;
/** `RootStringCheckSum` of an empty root string ("not bound to a site"). */
const EMPTY_ROOT_CHECKSUM = 0x50475342;
const MAX_NAME_LENGTH = 255;

/**
 * Wrap a font file in an EOT container, or `null` when it is not a font or
 * its `fsType` forbids embedding. `family` and `style` stand in for names the
 * file does not carry.
 */
export function wrapEot(font: Uint8Array, family: string, style: string): Uint8Array | null {
  const info = inspectSfnt(font);
  if (!info || !isEmbeddableFsType(info.fsType)) return null;
  // `inspectSfnt` checked that every table lies inside the file, and that the
  // one OS/2 table holds every field read here.
  const input = new DataView(font.buffer, font.byteOffset, font.byteLength);
  const os2 = findTable(input, 'OS/2')!;
  const head = findTable(input, 'head');
  const names = readNames(input);
  const strings = [
    names.get(1) ?? family,
    names.get(2) ?? style,
    names.get(5) ?? '',
    names.get(4) ?? `${family} ${style}`,
  ].map((s) => s.slice(0, MAX_NAME_LENGTH));

  // Fixed header, then per string its size and text plus 2 bytes of padding,
  // then the empty root string and the v2.2 EUDC / signature fields.
  const headerSize = 80 + strings.reduce((n, s) => n + 4 + s.length * 2, 0) + 24;
  const out = new Uint8Array(headerSize + font.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, out.length, true);
  v.setUint32(4, font.length, true);
  v.setUint32(8, EOT_VERSION, true);
  out.set(font.subarray(os2.offset + 32, os2.offset + 42), 16); // PANOSE
  v.setUint8(26, 1); // DEFAULT_CHARSET
  v.setUint8(27, info.italic ? 1 : 0);
  v.setUint32(28, info.weight, true);
  v.setUint16(32, info.fsType, true);
  v.setUint16(34, EOT_MAGIC, true);
  for (let i = 0; i < 4; i++) v.setUint32(36 + i * 4, input.getUint32(os2.offset + 42 + i * 4), true);
  if (os2.length >= 86) {
    v.setUint32(52, input.getUint32(os2.offset + 78), true);
    v.setUint32(56, input.getUint32(os2.offset + 82), true);
  }
  if (head && head.length >= 12) v.setUint32(60, input.getUint32(head.offset + 8), true);

  let at = 80;
  for (const s of strings) {
    at += 2; // padding
    v.setUint16(at, s.length * 2, true);
    at += 2;
    for (let i = 0; i < s.length; i++, at += 2) v.setUint16(at, s.charCodeAt(i), true);
  }
  v.setUint32(at + 4, EMPTY_ROOT_CHECKSUM, true); // after padding and size 0
  out.set(font, headerSize);
  return out;
}

function findTable(view: DataView, tag: string): { offset: number; length: number } | undefined {
  for (let i = 0; i < view.getUint16(4); i++) {
    const record = 12 + i * 16;
    if ([...tag].every((c, j) => view.getUint8(record + j) === c.charCodeAt(0))) {
      return { offset: view.getUint32(record + 8), length: view.getUint32(record + 12) };
    }
  }
  return undefined;
}

/** Windows Unicode strings of the `name` table by name id, English first. */
function readNames(view: DataView): Map<number, string> {
  const names = new Map<number, string>();
  const table = findTable(view, 'name');
  if (!table || table.length < 6) return names;
  const end = table.offset + table.length;
  const count = view.getUint16(table.offset + 2);
  const storage = table.offset + view.getUint16(table.offset + 4);
  for (let i = 0; i < count; i++) {
    const record = table.offset + 6 + i * 12;
    if (record + 12 > end) break;
    if (view.getUint16(record) !== 3) continue;
    const english = view.getUint16(record + 4) === 0x409;
    const id = view.getUint16(record + 6);
    if (names.has(id) && !english) continue;
    const length = view.getUint16(record + 8);
    const start = storage + view.getUint16(record + 10);
    if (start + length > end) continue;
    let text = '';
    for (let j = 0; j + 1 < length; j += 2) text += String.fromCharCode(view.getUint16(start + j));
    if (text) names.set(id, text);
  }
  return names;
}
