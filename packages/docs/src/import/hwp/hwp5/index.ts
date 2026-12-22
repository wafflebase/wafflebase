/**
 * HWP 5.0 binary reader: CFB container → FileHeader → DocInfo tables →
 * BodyText (or decrypted ViewText) sections → `HwpDocument` IR.
 *
 * Reference: Hancom "한글 문서 파일 구조 5.0" rev 1.3 and
 * "한글 문서 파일 구조 - 배포용 문서" rev 1.2.
 */
import type { HwpBinData, HwpDocument, HwpSection } from '../ir.js';
import { HwpImportError, trackBytes, type HwpReadContext } from '../limits.js';
import { parseSection } from './bodytext.js';
import { openHwp5Container, type Hwp5Container } from './container.js';
import { decodeDocInfo, type Hwp5BinEntry } from './docinfo.js';
import { decryptViewText } from './distribution.js';
import { inflateRaw, inflateStream } from './inflate.js';
import { buildRecordTree, parseRecords } from './records.js';

/** Hex storage name: `BIN000A`. */
function binStreamBase(storageId: number): string {
  return `BIN${storageId.toString(16).toUpperCase().padStart(4, '0')}`;
}

function findBinStream(container: Hwp5Container, entry: Hwp5BinEntry): Uint8Array | undefined {
  const base = binStreamBase(entry.storageId);
  const direct = container.stream(`BinData/${base}.${entry.ext}`);
  if (direct) return direct;
  // Extension mismatch / missing: match on the storage-id prefix.
  const prefix = `bindata/${base.toLowerCase()}.`;
  const alt = container.list('BinData').find((p) => p.toLowerCase().startsWith(prefix));
  return alt ? container.stream(alt) : undefined;
}

function makeBinData(
  container: Hwp5Container,
  entry: Hwp5BinEntry,
  docCompressed: boolean,
  ctx: HwpReadContext,
): HwpBinData {
  const ext = entry.ext.toLowerCase();
  return {
    ext,
    kind: entry.kind,
    load: async () => {
      if (entry.kind === 'link') {
        throw new HwpImportError('unsupported', 'Linked (external) image');
      }
      const raw = findBinStream(container, entry);
      if (!raw) throw new HwpImportError('invalid', `BinData ${entry.id} missing`);
      const compressed =
        entry.compression === 'compress' || (entry.compression === 'default' && docCompressed);
      if (!compressed) {
        trackBytes(ctx, raw.byteLength);
        return raw;
      }
      const { limits } = ctx;
      let out: Uint8Array;
      try {
        out = await inflateRaw(
          raw,
          Math.min(limits.maxStreamBytes, Math.max(raw.byteLength, 1) * limits.maxCompressionRatio),
        );
      } catch (e) {
        if (e instanceof HwpImportError && e.code === 'limit') throw e;
        // Some writers store bytes raw despite the compress attribute.
        trackBytes(ctx, raw.byteLength);
        return raw;
      }
      trackBytes(ctx, out.byteLength, raw.byteLength);
      return out;
    },
  };
}

async function readStream(
  container: Hwp5Container,
  path: string,
  compressed: boolean,
  ctx: HwpReadContext,
  encrypted = false,
): Promise<Uint8Array | undefined> {
  const raw = container.stream(path);
  if (!raw) return undefined;
  if (raw.byteLength > ctx.limits.maxStreamBytes) {
    throw new HwpImportError('limit', `Stream too large (${path})`);
  }
  const plain = encrypted ? decryptViewText(raw) : raw;
  if (compressed) return inflateStream(ctx, plain);
  trackBytes(ctx, plain.byteLength);
  return plain;
}

/** Decode an HWP 5.0 binary (CFB) file into the IR. */
export async function readHwp5(buffer: ArrayBuffer, ctx: HwpReadContext): Promise<HwpDocument> {
  const container = openHwp5Container(buffer, ctx);
  const { header } = container;

  const docInfoStream = await readStream(container, 'DocInfo', header.compressed, ctx);
  if (!docInfoStream) throw new HwpImportError('invalid', 'HWP DocInfo missing');
  const docInfo = decodeDocInfo(parseRecords(docInfoStream, ctx), header.versionNumber);

  const binData = new Map<string, HwpBinData>();
  for (const entry of docInfo.binEntries) {
    binData.set(String(entry.id), makeBinData(container, entry, header.compressed, ctx));
  }

  // Distribution documents keep their body in ViewText; fall back to
  // BodyText if a writer set the flag without encrypting.
  const useViewText = header.distribution && container.stream('ViewText/Section0') !== undefined;
  const storage = useViewText ? 'ViewText' : 'BodyText';

  const sections: HwpSection[] = [];
  let failure: unknown;
  for (let i = 0; i < ctx.limits.maxEntries; i++) {
    const path = `${storage}/Section${i}`;
    let stream: Uint8Array | undefined;
    try {
      stream = await readStream(container, path, header.compressed, ctx, useViewText);
    } catch (e) {
      if (e instanceof HwpImportError && e.code === 'limit') throw e;
      // One corrupt section should not sink the whole import.
      failure ??= e;
      if (container.stream(`${storage}/Section${i + 1}`)) continue;
      break;
    }
    if (!stream) break;
    sections.push(parseSection(buildRecordTree(parseRecords(stream, ctx)), ctx));
  }
  if (sections.length === 0 && failure) {
    throw failure instanceof HwpImportError
      ? failure
      : new HwpImportError('invalid', 'Unreadable HWP body');
  }
  if (useViewText && sections.length > 0) ctx.report.distributionDecrypted += 1;

  return {
    format: 'hwp5',
    version: header.version,
    fontFaces: docInfo.fontFaces,
    charShapes: docInfo.charShapes,
    paraShapes: docInfo.paraShapes,
    styles: docInfo.styles,
    borderFills: docInfo.borderFills,
    numberings: docInfo.numberings,
    bullets: docInfo.bullets,
    binData,
    sections,
  };
}
