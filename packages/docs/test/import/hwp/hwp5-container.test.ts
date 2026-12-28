import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HwpRecordNode } from '../../../src/import/hwp/hwp5/records.js';

const seen: HwpRecordNode[][] = [];
vi.mock('../../../src/import/hwp/hwp5/bodytext.js', () => ({
  parseSection: (roots: HwpRecordNode[]) => {
    seen.push(roots);
    return { headers: [], footers: [], paragraphs: [] };
  },
}));

const { readHwp5 } = await import('../../../src/import/hwp/hwp5/index.js');
const { parseFileHeader } = await import('../../../src/import/hwp/hwp5/container.js');
const { inflateRaw } = await import('../../../src/import/hwp/hwp5/inflate.js');
const { TAG } = await import('../../../src/import/hwp/hwp5/records.js');
const { createHwpReadContext, readHwpDocument } = await import('../../../src/import/hwp/index.js');
const { HwpImportError } = await import('../../../src/import/hwp/limits.js');
const { buildHwp5, concatBytes, deflate, encodeRecord, fileHeader, minimalDocInfo, payload } = await import(
  './helpers/hwp5-builder.js'
);

const PARA_TEXT = 'Hello';
function section(text = PARA_TEXT): Uint8Array {
  return concatBytes([
    encodeRecord(TAG.PARA_HEADER, 0, payload().u32(text.length).u32(0).u16(0).u8(0).build()),
    encodeRecord(TAG.PARA_TEXT, 1, payload().utf16(text).build()),
  ]);
}

function sectionText(roots: HwpRecordNode[]): string {
  const textRec = roots[0].children.find((c) => c.tag === TAG.PARA_TEXT)!;
  let s = '';
  for (let i = 0; i < textRec.data.byteLength; i += 2) s += String.fromCharCode(textRec.data[i] | (textRec.data[i + 1] << 8));
  return s;
}

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toBeInstanceOf(HwpImportError);
  await expect(p).rejects.toMatchObject({ code });
}

beforeEach(() => {
  seen.length = 0;
});

describe('HWP5 container', () => {
  it('parses the FileHeader version and flags', () => {
    const h = parseFileHeader(fileHeader(0x05, [5, 0, 2, 5]));
    expect(h).toMatchObject({ version: '5.0.2.5', versionNumber: 0x05000205, compressed: true, distribution: true });
  });

  it.each([true, false])('reads DocInfo + sections (compressed=%s)', async (compressed) => {
    const charShape = encodeRecord(TAG.CHAR_SHAPE, 1, new Uint8Array(72));
    const buf = buildHwp5({ docInfo: minimalDocInfo([charShape]), sections: [section('A'), section('BC')], compressed });
    const ctx = createHwpReadContext();
    const doc = await readHwpDocument(buf, ctx);
    expect(doc.format).toBe('hwp5');
    expect(doc.version).toBe('5.1.0.1');
    expect(doc.fontFaces.map((f) => f[0].name)).toEqual(['Font0', 'Font1', 'Font2', 'Font3', 'Font4', 'Font5', 'Font6']);
    expect(doc.charShapes).toHaveLength(1);
    expect(doc.sections).toHaveLength(2);
    expect(seen.map(sectionText)).toEqual(['A', 'BC']);
    expect(ctx.report.distributionDecrypted).toBe(0);
  });

  describe('corrupt section recovery', () => {
    const GARBAGE = Uint8Array.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);

    it('skips a corrupt section and keeps reading the next ones', async () => {
      const buf = buildHwp5({
        docInfo: minimalDocInfo(),
        sections: [section('A'), section('B'), section('C')],
        rawSections: { 1: GARBAGE },
      });
      const doc = await readHwpDocument(buf, createHwpReadContext());
      expect(doc.sections).toHaveLength(2);
      expect(seen.map(sectionText)).toEqual(['A', 'C']);
    });

    it('stops at a corrupt last section', async () => {
      const buf = buildHwp5({ docInfo: minimalDocInfo(), sections: [section('A'), section('B')], rawSections: { 1: GARBAGE } });
      const doc = await readHwpDocument(buf, createHwpReadContext());
      expect(seen.map(sectionText)).toEqual(['A']);
      expect(doc.sections).toHaveLength(1);
    });

    it('rethrows when no section could be read', async () => {
      const buf = buildHwp5({ docInfo: minimalDocInfo(), sections: [section('A')], rawSections: { 0: GARBAGE } });
      await expectCode(readHwp5(buf, createHwpReadContext()), 'invalid');
    });

    it('lets a limit error through instead of skipping the section', async () => {
      const big = section('x'.repeat(5000));
      const buf = buildHwp5({ docInfo: minimalDocInfo(), sections: [section('A'), big, section('C')] });
      await expectCode(readHwp5(buf, createHwpReadContext({ maxStreamBytes: 4000 })), 'limit');
    });

    it('reads BodyText when a distribution document has no ViewText', async () => {
      const buf = buildHwp5({
        docInfo: minimalDocInfo(),
        sections: [section('plain')],
        distribution: true,
        storage: 'BodyText',
      });
      const ctx = createHwpReadContext();
      await readHwpDocument(buf, ctx);
      expect(seen.map(sectionText)).toEqual(['plain']);
      expect(ctx.report.distributionDecrypted).toBe(0);
    });
  });

  it('rejects password-protected and DRM documents as encrypted', async () => {
    const pw = buildHwp5({ docInfo: minimalDocInfo(), sections: [section()], flags: 0x02 });
    await expectCode(readHwp5(pw, createHwpReadContext()), 'encrypted');
    const drm = buildHwp5({ docInfo: minimalDocInfo(), sections: [section()], flags: 0x10 });
    await expectCode(readHwp5(drm, createHwpReadContext()), 'encrypted');
  });

  it('rejects a bad signature and a non-CFB buffer as invalid', async () => {
    const CFB = (await import('cfb')).default;
    const cfb = CFB.utils.cfb_new();
    const bad = fileHeader(0x01);
    bad[0] = 0x58;
    CFB.utils.cfb_add(cfb, '/FileHeader', bad);
    const out = CFB.write(cfb, { type: 'buffer' }) as Uint8Array;
    await expectCode(readHwp5(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer, createHwpReadContext()), 'invalid');

    const junk = new Uint8Array(1024);
    junk.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    await expectCode(readHwp5(junk.buffer, createHwpReadContext()), 'invalid');
  });

  it.each([true, false])('decrypts distribution ViewText sections (compressed=%s)', async (compressed) => {
    const buf = buildHwp5({
      docInfo: minimalDocInfo(),
      sections: [section('비공개'), section('two')],
      compressed,
      distribution: { seed: 0x2468ace1 },
    });
    const ctx = createHwpReadContext();
    const doc = await readHwp5(buf, ctx);
    expect(doc.sections).toHaveLength(2);
    expect(seen.map((r) => r[0].tag)).toEqual([TAG.PARA_HEADER, TAG.PARA_HEADER]);
    expect(seen.map(sectionText)).toEqual(['비공개', 'two']);
    expect(ctx.report.distributionDecrypted).toBe(1);
  });

  it('lazily loads BinData, inflating per the entry compress attribute', async () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const docInfo = minimalDocInfo([
      encodeRecord(TAG.BIN_DATA, 1, payload().u16(0x0001).u16(1).hwpString('png').build()), // default → compressed
      encodeRecord(TAG.BIN_DATA, 1, payload().u16(0x0021).u16(0x1a).hwpString('BMP').build()), // no-compress
      encodeRecord(TAG.BIN_DATA, 1, payload().u16(0x0000).hwpString('c:\\x.jpg').hwpString('x.jpg').build()), // link
    ]);
    const buf = buildHwp5({
      docInfo,
      sections: [section()],
      binData: { 'BIN0001.png': deflate(png), 'BIN001A.BMP': png },
    });
    const doc = await readHwp5(buf, createHwpReadContext());
    expect([...doc.binData.keys()]).toEqual(['1', '2', '3']);
    expect(doc.binData.get('1')).toMatchObject({ ext: 'png', kind: 'embedding' });
    expect(await doc.binData.get('1')!.load()).toEqual(png);
    expect(doc.binData.get('2')!.ext).toBe('bmp');
    expect(await doc.binData.get('2')!.load()).toEqual(png);
    expect(doc.binData.get('3')).toMatchObject({ kind: 'link', ext: 'jpg' });
    await expect(doc.binData.get('3')!.load()).rejects.toBeInstanceOf(HwpImportError);
  });

  it('enforces the decompressed stream cap', async () => {
    const big = section('x'.repeat(5000));
    const buf = buildHwp5({ docInfo: minimalDocInfo(), sections: [big] });
    await expectCode(readHwp5(buf, createHwpReadContext({ maxStreamBytes: 4096 })), 'limit');
    await expectCode(readHwp5(buf, createHwpReadContext({ maxCompressionRatio: 2 })), 'limit');
  });
});

describe('inflateRaw', () => {
  it('keeps output from a truncated stream and rejects garbage', async () => {
    const data = Uint8Array.from({ length: 20000 }, (_, i) => (i * 31) % 251);
    const full = deflate(data);
    expect(await inflateRaw(full, 1 << 20)).toEqual(data);
    const padded = concatBytes([full, new Uint8Array(13)]);
    expect(await inflateRaw(padded, 1 << 20)).toEqual(data);
    const partial = await inflateRaw(full.subarray(0, full.byteLength >> 1), 1 << 20);
    expect(partial.byteLength).toBeGreaterThan(0);
    expect(data.subarray(0, partial.byteLength)).toEqual(partial);
    await expect(inflateRaw(Uint8Array.from([0xff, 0xff, 0xff, 0xff]), 100)).rejects.toMatchObject({ code: 'invalid' });
    await expect(inflateRaw(full, 100)).rejects.toMatchObject({ code: 'limit' });
  });

  it('returns nothing, not an error, for a valid empty stream', async () => {
    const empty = deflate(new Uint8Array(0));
    expect((await inflateRaw(empty, 100)).byteLength).toBe(0);
    const g = globalThis as { DecompressionStream?: unknown };
    const saved = g.DecompressionStream;
    g.DecompressionStream = undefined;
    try {
      expect((await inflateRaw(empty, 100)).byteLength).toBe(0);
      await expect(inflateRaw(Uint8Array.from([0xff, 0xff, 0xff, 0xff]), 100)).rejects.toMatchObject({
        code: 'invalid',
      });
    } finally {
      g.DecompressionStream = saved;
    }
  });
});

describe('inflateRaw with a lossy DecompressionStream (Chrome)', () => {
  it('recovers the tail that a failing write drops', { timeout: 20_000 }, async () => {
    const zlib = await import('node:zlib');
    // Poorly compressible data so the tail spans many output bytes.
    let seed = 1;
    const data = Uint8Array.from({ length: 300000 }, () => {
      seed = (seed * 1103515245 + 12345) >>> 0;
      return 60 + ((seed >>> 24) % 40);
    });
    const full = deflate(data);
    const padded = concatBytes([full, new Uint8Array(3000).fill(7)]);
    // Chrome's behaviour: a write that runs past the end of the deflate
    // stream throws and enqueues nothing, losing everything that write
    // decoded; earlier writes keep their output.
    class LossyDecompressionStream extends TransformStream<Uint8Array, Uint8Array> {
      constructor() {
        let seen: Uint8Array = new Uint8Array(0);
        let emitted = 0;
        super({
          transform(chunk, controller) {
            seen = concatBytes([seen, chunk]);
            if (seen.byteLength > full.byteLength) throw new TypeError('Junk found after end of compressed data');
            const out = zlib.inflateRawSync(seen, { finishFlush: zlib.constants.Z_SYNC_FLUSH });
            controller.enqueue(new Uint8Array(out.subarray(emitted)));
            emitted = out.byteLength;
          },
        });
      }
    }
    const g = globalThis as { DecompressionStream?: unknown };
    const saved = g.DecompressionStream;
    g.DecompressionStream = LossyDecompressionStream;
    try {
      expect(await inflateRaw(padded, 1 << 20)).toEqual(data);
    } finally {
      g.DecompressionStream = saved;
    }
  });
});

describe('inflateRaw without DecompressionStream (node:zlib fallback)', () => {
  it('inflates, keeps truncated output and enforces the cap', async () => {
    const g = globalThis as { DecompressionStream?: unknown };
    const saved = g.DecompressionStream;
    g.DecompressionStream = undefined;
    try {
      const data = Uint8Array.from({ length: 20000 }, (_, i) => (i * 31) % 251);
      const full = deflate(data);
      expect(await inflateRaw(full, 1 << 20)).toEqual(data);
      const partial = await inflateRaw(full.subarray(0, full.byteLength >> 1), 1 << 20);
      expect(data.subarray(0, partial.byteLength)).toEqual(partial);
      await expect(inflateRaw(full, 100)).rejects.toMatchObject({ code: 'limit' });
      await expect(inflateRaw(Uint8Array.from([0xff, 0xff, 0xff, 0xff]), 100)).rejects.toMatchObject({ code: 'invalid' });
    } finally {
      g.DecompressionStream = saved;
    }
  });
});
