/**
 * Fonts a deck carries in `<p:embeddedFontLst>`.
 *
 * Each `<p:embeddedFont>` names a typeface and up to four style parts. A part
 * is an EOT container around an sfnt, or occasionally the bare sfnt. Text runs
 * refer to the declared typeface, which need not equal the sfnt's own family
 * name, so faces are registered under the declared one.
 */
import { isDeckFontFamily, MAX_DECK_FONTS, type DeckFont } from '../../model/deck-fonts';
import { inspectSfnt, isEmbeddableFsType, type SfntInfo } from '../../model/sfnt';
import { unpackMtx } from './mtx';
import type { PptxRel } from './rels';
import { resolveRelsTarget } from './rels';
import type { ImportReport } from './report';
import type { PptxArchive } from './unzip';
import { attr, child, children, descendant, NS } from './xml';

/** Stores a font file and returns the URL to keep on `meta.fonts`. */
export type UploadFont = (bytes: Uint8Array, mime: string) => Promise<string>;

const EOT_VERSIONS = new Set([0x00010000, 0x00020001, 0x00020002]);
const EOT_MAGIC = 0x504c;
/** Fixed part of the EOT header, up to the variable-length name strings. */
const EOT_FIXED_HEADER = 82;
const EOT_COMPRESSED = 0x4;
const EOT_XOR_ENCRYPTED = 0x10000000;
/** What every byte of the font is XORed with (`TTEMBED_XORENCRYPTDATA`). */
const EOT_XOR_KEY = 0x50;

const SLOTS = ['regular', 'bold', 'italic', 'boldItalic'] as const;
type Slot = (typeof SLOTS)[number];

/** A family name ending in a weight: "X Bold", "X Semi-Bold", "X Light Italics". */
const WEIGHT_NAME =
  /(?:^|[\s_-]|semi|demi|extra|ultra)(?:thin|hairline|light|medium|bold|black|heavy)(?:[\s_-]*(?:italics?|oblique))?(?:\s*\(?\d+\)?)?$/i;

/**
 * The sfnt inside a `.fntdata` part, or `null` when it is malformed or declares
 * that it may not be embedded in an editable document. `data` is untrusted.
 */
export function extractFont(
  data: Uint8Array,
): { bytes: Uint8Array; info: SfntInfo } | null {
  let bytes = data;
  let info = inspectSfnt(data);
  if (!info) {
    const payload = eotPayload(data);
    if (!payload) return null;
    bytes = payload;
    info = inspectSfnt(payload);
  }
  return info && isEmbeddableFsType(info.fsType) ? { bytes, info } : null;
}

function eotPayload(data: Uint8Array): Uint8Array | null {
  if (data.length < EOT_FIXED_HEADER) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const eotSize = view.getUint32(0, true);
  const fontSize = view.getUint32(4, true);
  if (view.getUint16(34, true) !== EOT_MAGIC) return null;
  if (!EOT_VERSIONS.has(view.getUint32(8, true))) return null;
  const flags = view.getUint32(12, true);
  if (!isEmbeddableFsType(view.getUint16(32, true))) return null;
  if (eotSize > data.length || fontSize === 0) return null;
  if (fontSize > eotSize - EOT_FIXED_HEADER) return null;
  // Copied, so the upload never carries the container's buffer.
  const font = data.slice(eotSize - fontSize, eotSize);
  if (flags & EOT_XOR_ENCRYPTED) font.forEach((v, i) => (font[i] = v ^ EOT_XOR_KEY));
  return flags & EOT_COMPRESSED ? unpackMtx(font) : font;
}

/**
 * Upload the embedded fonts whose typeface is in `used` and return their
 * `meta.fonts` entries. A face that cannot be used, or whose upload fails,
 * is counted on `report` and its text falls back like any missing font.
 */
export async function importEmbeddedFonts(opts: {
  archive: PptxArchive;
  presentation: Document;
  presRels: Map<string, PptxRel>;
  used: Iterable<string>;
  uploadFont?: UploadFont;
  report: ImportReport;
}): Promise<DeckFont[]> {
  const { archive, presentation, presRels, uploadFont, report } = opts;
  const list = descendant(presentation, 'embeddedFontLst');
  if (!list) return [];
  // CSS matches family names case-insensitively.
  const used = new Set([...opts.used].map((f) => f.toLowerCase()));

  const faces: Array<{ family: string; slot: Slot; slots: Set<Slot>; path?: string }> = [];
  for (const entry of children(list, 'embeddedFont')) {
    const font = child(entry, 'font');
    const family = (font && attr(font, 'typeface'))?.trim();
    if (!family || !used.has(family.toLowerCase())) continue;
    // The app already loads the families this refuses; the deck uses those.
    if (!isDeckFontFamily(family)) continue;
    const paths = new Map<Slot, string | undefined>();
    for (const slot of SLOTS) {
      const ref = child(entry, slot);
      if (!ref) continue;
      const rel = presRels.get(ref.getAttributeNS(NS.R, 'id') || ref.getAttribute('r:id') || '');
      paths.set(
        slot,
        rel?.type === 'font' && !rel.external
          ? resolveRelsTarget('ppt/presentation.xml', rel.target)
          : undefined,
      );
    }
    // Google Slides writes the plain font again where it has no bold one.
    // Loaded as bold, it would keep the browser from emboldening the text.
    for (const [plain, bold] of [['regular', 'bold'], ['italic', 'boldItalic']] as const) {
      if (await sameFile(archive, paths.get(plain), paths.get(bold))) paths.delete(bold);
    }
    const slots = new Set(paths.keys());
    for (const [slot, path] of paths) faces.push({ family, slot, slots, path });
  }

  const stored = new Map<string, Promise<{ src: string; info: SfntInfo }>>();
  const store = (path: string) => {
    let pending = stored.get(path);
    if (!pending) {
      pending = (async () => {
        const data = await archive.readBytes(path);
        const font = data && extractFont(data);
        if (!font || !uploadFont) throw new Error(`unusable embedded font: ${path}`);
        return { src: await uploadFont(font.bytes, font.info.mime), info: font.info };
      })();
      stored.set(path, pending);
    }
    return pending;
  };

  const results = await Promise.all(
    faces.map(async ({ family, slot, slots, path }, i): Promise<DeckFont | undefined> => {
      if (!path || i >= MAX_DECK_FONTS) return undefined;
      try {
        const { src, info } = await store(path);
        return { family, src, ...descriptors(family, slot, slots, info) };
      } catch {
        return undefined;
      }
    }),
  );
  const fonts = results.filter((f): f is DeckFont => f !== undefined);
  report.skippedFonts += results.length - fonts.length;
  return fonts;
}

async function sameFile(archive: PptxArchive, a?: string, b?: string): Promise<boolean> {
  if (!a || !b) return false;
  if (a === b) return true;
  const [x, y] = await Promise.all([archive.readBytes(a), archive.readBytes(b)]);
  return !!x && x.length === y?.length && x.every((v, i) => v === y[i]);
}

/**
 * `@font-face` descriptors for one face. A family that is itself a weight
 * ("X Bold", or an OS/2 weight other than 400) and has no separate bold part
 * claims every weight: PowerPoint draws `b="1"` in it as is, while a browser
 * would embolden a face registered as normal. A plain regular face stays
 * normal, so bold still looks bold.
 */
function descriptors(
  family: string,
  slot: Slot,
  slots: Set<Slot>,
  info: SfntInfo,
): Pick<DeckFont, 'weight' | 'style'> {
  const bold = slot === 'bold' || slot === 'boldItalic';
  const hasBold = slots.has('bold') || slots.has('boldItalic');
  const hasItalic = slots.has('italic') || slots.has('boldItalic');
  const isWeight = info.weight !== 400 || WEIGHT_NAME.test(family);
  const italic =
    slot === 'italic' || slot === 'boldItalic' || (slot === 'regular' && !hasItalic && info.italic);
  return {
    ...(bold ? { weight: '700' } : !hasBold && isWeight ? { weight: '1 1000' } : {}),
    ...(italic && { style: 'italic' as const }),
  };
}
