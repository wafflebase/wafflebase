/**
 * A document embedded in a slide (`<p:oleObj>`: a worksheet, an equation),
 * which the slide shows as a picture. It is kept as the file it is so that a
 * PPTX export can give it back. Nothing here opens it, and nothing may: it
 * comes from the deck, or from whoever wrote to the document.
 */
export interface EmbeddedObject {
  /** The program it belongs to, such as `Excel.Sheet.12`. */
  progId: string;
  /** File extension of its part. */
  ext: string;
  /** The part, as base64. */
  data: string;
}

/**
 * Largest part we keep. It lives in the document, which everyone who opens the
 * deck loads and whose size is limited, not beside it like a picture.
 */
export const MAX_EMBEDDED_OBJECT_BYTES = 256 * 1024;

/**
 * Parts we keep: Office files without macros, and OLE containers. By the type
 * a PPTX declares for each.
 */
const CONTENT_TYPES = new Map([
  ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ['sldx', 'application/vnd.openxmlformats-officedocument.presentationml.slide'],
  ['vsdx', 'application/vnd.ms-visio.drawing'],
  ['bin', 'application/vnd.openxmlformats-officedocument.oleObject'],
  ['xls', 'application/vnd.ms-excel'],
  ['doc', 'application/msword'],
  ['ppt', 'application/vnd.ms-powerpoint'],
]);

export interface EmbeddedObjectFile {
  progId: string;
  ext: string;
  contentType: string;
  /** An Office Open XML file rather than an OLE container. */
  isPackage: boolean;
  bytes: Uint8Array;
}

/** `Ole10Native`, the stream in which the Packager keeps a file of any kind. */
const PACKAGED_FILE = Array.from('Ole10Native', (c) => [c.charCodeAt(0), 0]).flat();

/**
 * Check a part: a program's name, a known extension, and bytes that match it.
 * A file wrapped by the Packager is refused, since that could be a program.
 */
export function embeddedObjectFile(progId: unknown, ext: string, bytes: Uint8Array): EmbeddedObjectFile | undefined {
  const contentType = CONTENT_TYPES.get(ext);
  if (!contentType || typeof progId !== 'string' || !/^[A-Za-z][\w.-]{0,63}$/.test(progId)) return undefined;
  if (bytes.length > MAX_EMBEDDED_OBJECT_BYTES || /^package/i.test(progId)) return undefined;
  const starts = (...magic: number[]): boolean => magic.every((v, i) => bytes[i] === v);
  const isPackage = starts(0x50, 0x4b, 3, 4);
  const isOle = starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
  if (isPackage !== /x$/.test(ext) || isPackage === isOle) return undefined;
  if (isOle && includes(bytes, PACKAGED_FILE)) return undefined;
  return { progId, ext, contentType, isPackage, bytes };
}

function includes(bytes: Uint8Array, wanted: readonly number[]): boolean {
  for (let at = bytes.indexOf(wanted[0]); at >= 0; at = bytes.indexOf(wanted[0], at + 1)) {
    if (wanted.every((v, i) => bytes[at + i] === v)) return true;
  }
  return false;
}

/** The object a picture carries as stored, checked: anyone may have written it. */
export function readEmbeddedObject(raw: unknown): EmbeddedObjectFile | undefined {
  const { progId, ext, data } = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (typeof ext !== 'string' || typeof data !== 'string') return undefined;
  if (data.length > Math.ceil(MAX_EMBEDDED_OBJECT_BYTES / 3) * 4) return undefined;
  try {
    return embeddedObjectFile(progId, ext, Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
  } catch {
    return undefined; // not base64
  }
}

export function storeEmbeddedObject({ progId, ext, bytes }: EmbeddedObjectFile): EmbeddedObject {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { progId, ext, data: btoa(binary) };
}
