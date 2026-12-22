/**
 * Legacy HWP 3.x (한글 3.0 / 96 / 97) binary reader.
 *
 * File layout (format reading ported from rhwp (MIT), `src/parser/hwp3/`):
 *   30-byte signature "HWP Document File V3.00 \x1a\x01\x02\x03\x04\x05"
 *   128-byte document info (paper, margins, compressed/encrypted flags)
 *   1008-byte document summary
 *   info block (`infoBlockLength` bytes)
 *   body — raw-deflated when the compressed flag is set:
 *     7 font-name lists, styles, the main paragraph list, then
 *     additional info blocks (#1 = embedded images, …) until id 0.
 */
import { emptyFontFaces, type HwpBinData, type HwpDocument, type HwpParagraph, type HwpSection } from '../ir.js';
import { HwpImportError, trackBytes, type HwpReadContext } from '../limits.js';
import { defaultCharShape, defaultParaShape, type HwpStyle } from '../ir.js';
import { decodeKchar } from './hchar.js';
import { inflateHwp3Body } from './inflate.js';
import { parseParagraphList, type Hwp3State } from './paragraph.js';
import {
  DOC_INFO_SIZE,
  DOC_SUMMARY_SIZE,
  FONT_NAME_SIZE,
  HWP3_UNIT,
  Interner,
  readCharShape,
  readDocInfo,
  readDocSummary,
  readParaShape,
  toIrCharShape,
  toIrParaShape,
  type Hwp3DocSummary,
} from './records.js';
import { Hwp3Eof, Hwp3Reader } from './reader.js';

export { decodeHchar, decodeKchar } from './hchar.js';

const SIGNATURE = 'HWP Document File V3.00';
const SIGNATURE_SIZE = 30;

/** Additional info block id for embedded pictures. */
const BLOCK_PICTURE = 1;

/** Decode a legacy HWP 3.x binary file into the IR. */
export async function readHwp3(buffer: ArrayBuffer, ctx: HwpReadContext): Promise<HwpDocument> {
  const bytes = new Uint8Array(buffer);
  const headerEnd = SIGNATURE_SIZE + DOC_INFO_SIZE + DOC_SUMMARY_SIZE;
  if (bytes.byteLength < headerEnd) {
    throw new HwpImportError('invalid', 'HWP 3.x file is truncated');
  }
  for (let i = 0; i < SIGNATURE.length; i++) {
    if (bytes[i] !== SIGNATURE.charCodeAt(i)) {
      throw new HwpImportError('invalid', 'Not an HWP 3.x document');
    }
  }

  const head = new Hwp3Reader(bytes);
  head.pos = SIGNATURE_SIZE;
  const info = readDocInfo(head);
  if (info.encrypted !== 0) {
    throw new HwpImportError('encrypted', 'Password-protected HWP 3.x document');
  }
  readDocSummary(head);
  const bodyStart = headerEnd + info.infoBlockLength;
  if (bodyStart > bytes.byteLength) {
    throw new HwpImportError('invalid', 'HWP 3.x info block exceeds the file');
  }
  const raw = bytes.subarray(bodyStart);
  let body: Uint8Array;
  if (info.compressed !== 0) {
    body = await inflateHwp3Body(raw, ctx);
  } else {
    trackBytes(ctx, raw.byteLength);
    body = raw;
  }

  const section: HwpSection = {
    pageDef: {
      width: info.paperWidth * HWP3_UNIT,
      height: info.paperLength * HWP3_UNIT,
      landscape: info.paperDirection !== 0,
      marginLeft: info.leftMargin * HWP3_UNIT,
      marginRight: info.rightMargin * HWP3_UNIT,
      marginTop: info.topMargin * HWP3_UNIT,
      marginBottom: info.bottomMargin * HWP3_UNIT,
      marginHeader: info.headerLength * HWP3_UNIT,
      marginFooter: info.footerLength * HWP3_UNIT,
      marginGutter: info.bindingMargin * HWP3_UNIT,
    },
    columnCount: 1,
    headers: [],
    footers: [],
    paragraphs: [],
  };

  const doc: HwpDocument = {
    format: 'hwp3',
    version: '3.0',
    fontFaces: emptyFontFaces(),
    charShapes: [],
    paraShapes: [],
    styles: [],
    borderFills: [],
    numberings: [],
    bullets: [],
    binData: new Map(),
    sections: [section],
  };

  const st: Hwp3State = {
    ctx,
    fontCounts: [0, 0, 0, 0, 0, 0, 0],
    charShapes: new Interner(),
    paraShapes: new Interner(),
    borderFills: new Interner(),
    styleCount: 0,
    pictures: new Map(),
    section,
  };
  // Index 0 of both tables is a neutral fallback (empty cells, lists that
  // start with "follow previous paragraph shape").
  st.charShapes.intern(defaultCharShape());
  st.paraShapes.intern(defaultParaShape());

  const r = new Hwp3Reader(body);
  const paragraphs: HwpParagraph[] = section.paragraphs;
  let complete = false;
  try {
    readFontFaces(r, doc);
    st.fontCounts = doc.fontFaces.map((list) => list.length);
    readStyles(r, st, doc.styles);
    parseParagraphList(r, st, 0, paragraphs);
    complete = true;
  } catch (err) {
    if (!(err instanceof Hwp3Eof)) throw err;
    // Truncated body: keep everything decoded before the cut.
  }
  if (complete) readAdditionalBlocks(r, st, doc);
  else if (paragraphs.length === 0 && doc.styles.length === 0) {
    throw new HwpImportError('invalid', 'HWP 3.x body is truncated');
  }

  // Pictures whose bytes are not embedded are links to external files.
  for (const [name, key] of st.pictures) {
    if (!doc.binData.has(key)) doc.binData.set(key, linkedBinData(name));
  }

  if (doc.styles.length === 0) {
    doc.styles.push({ name: '바탕글', engName: 'Normal', kind: 'para', paraShapeId: 0, charShapeId: 0 });
  }
  doc.charShapes = st.charShapes.items;
  doc.paraShapes = st.paraShapes.items;
  doc.borderFills = st.borderFills.items;
  return doc;
}

function readFontFaces(r: Hwp3Reader, doc: HwpDocument): void {
  for (let lang = 0; lang < 7; lang++) {
    const count = r.u16();
    for (let k = 0; k < count; k++) {
      const name = decodeKchar(r.bytesN(FONT_NAME_SIZE)).trim();
      const mapped = Object.prototype.hasOwnProperty.call(FONT_RENAMES, name) ? FONT_RENAMES[name] : undefined;
      doc.fontFaces[lang].push(mapped ? { name: mapped, altName: name } : { name });
    }
  }
}

/**
 * HWP 3.x font names → the names Hancom's own HWP5 conversion uses
 * (ported from rhwp (MIT) `hwp3_font_name_to_hwp5`). The original is kept
 * as `altName`.
 */
const FONT_RENAMES: Record<string, string> = {
  신명조: '한양신명조',
  견명조: '한양견명조',
  중고딕: '한양중고딕',
  견고딕: '한양견고딕',
  그래픽: '한양그래픽',
  궁서: '한양궁서',
};

function readStyles(r: Hwp3Reader, st: Hwp3State, styles: HwpStyle[]): void {
  const count = r.u16();
  for (let k = 0; k < count; k++) {
    const name = decodeKchar(r.bytesN(20)).trim();
    const cs = readCharShape(r);
    const ps = readParaShape(r);
    styles.push({
      name: name || `Style ${k + 1}`,
      kind: 'para',
      charShapeId: st.charShapes.intern(toIrCharShape(cs, st.fontCounts)),
      paraShapeId: st.paraShapes.intern(toIrParaShape(ps)),
    });
  }
  st.styleCount = styles.length;
}

/** Additional info blocks after the paragraph list: `u32 id` (0 = end), `u32 length`, data. */
function readAdditionalBlocks(r: Hwp3Reader, st: Hwp3State, doc: HwpDocument): void {
  try {
    while (r.remaining >= 4) {
      const id = r.u32();
      if (id === 0) return;
      const length = r.u32();
      const data = r.bytesN(length);
      if (id === BLOCK_PICTURE && data.byteLength >= 32) {
        // 16-byte kchar name, 16 reserved bytes, then the image bytes.
        const name = decodeKchar(data.subarray(0, 16)).trim();
        let key = st.pictures.get(name);
        if (!key) {
          key = name;
          st.pictures.set(name, key);
        }
        doc.binData.set(key, embeddedBinData(data.subarray(32)));
      }
      // #2 OLE storage, #3 hyperlink targets, #6 page background: not imported.
    }
  } catch (err) {
    if (!(err instanceof Hwp3Eof)) throw err;
  }
}

/** Sniff an embedded image's extension from its magic bytes (ported from rhwp (MIT)). */
export function sniffImageExt(b: Uint8Array): string {
  const starts = (...m: number[]) => m.every((v, i) => b[i] === v);
  if (starts(0xff, 0xd8, 0xff)) return 'jpg';
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'png';
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'gif';
  if (starts(0x42, 0x4d)) return 'bmp';
  if (starts(0xd7, 0xcd, 0xc6, 0x9a) || starts(0x01, 0x00, 0x09, 0x00)) return 'wmf';
  if (b.length >= 44 && starts(0x01, 0x00, 0x00, 0x00) && b[40] === 0x20 && b[41] === 0x45 && b[42] === 0x4d && b[43] === 0x46) {
    return 'emf';
  }
  if (starts(0x49, 0x49, 0x2a, 0x00) || starts(0x4d, 0x4d, 0x00, 0x2a)) return 'tif';
  return 'bin';
}

function embeddedBinData(bytes: Uint8Array): HwpBinData {
  return { ext: sniffImageExt(bytes), kind: 'embedding', load: async () => bytes };
}

function linkedBinData(name: string): HwpBinData {
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
  return {
    ext,
    kind: 'link',
    load: () => Promise.reject(new HwpImportError('unsupported', `Linked picture not embedded: ${name}`)),
  };
}

export type { Hwp3DocSummary };
