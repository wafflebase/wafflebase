// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { readEntryCapped, readHwpx } from '../../../src/import/hwp/hwpx/index.js';
import { createHwpReadContext, readHwpDocument } from '../../../src/import/hwp/index.js';
import { HwpImportError } from '../../../src/import/hwp/limits.js';
import { createHwpx, masterPageXml, para } from './helpers/hwpx-builder.js';

function texts(doc: Awaited<ReturnType<typeof readHwpx>>): string[] {
  return doc.sections.map((s) =>
    s.paragraphs.map((p) => p.inlines.map((i) => (i.kind === 'text' ? i.text : '')).join('')).join('\n'),
  );
}

describe('readHwpx package', () => {
  it('reads a minimal package through the sniffing entry point', async () => {
    const doc = await readHwpDocument(await createHwpx(), createHwpReadContext());
    expect(doc.format).toBe('hwpx');
    expect(texts(doc)).toEqual(['Hello']);
  });

  it('accepts a package without mimetype when header.xml is present', async () => {
    const doc = await readHwpx(await createHwpx({ mimetype: null }), createHwpReadContext());
    expect(texts(doc)).toEqual(['Hello']);
  });

  it('never inflates an oversized mimetype entry (zip bomb)', async () => {
    // 1 MB of zeros (anything over the 256-byte cap) deflates to ~1 KB.
    const src = new JSZip();
    const base = await JSZip.loadAsync(await createHwpx({ mimetype: null }));
    for (const f of Object.values(base.files)) if (!f.dir) src.file(f.name, await f.async('uint8array'));
    src.file('mimetype', new Uint8Array(1 << 20));
    const packed = await src.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
    expect(packed.byteLength).toBeLessThan(64 << 10);

    // Every loaded zip shares the ZipObject prototype: record what gets inflated.
    const proto = Object.getPrototypeOf(src.file('mimetype')!) as { async: (...a: unknown[]) => unknown };
    const original = proto.async;
    const inflated: string[] = [];
    proto.async = function (this: { name: string }, ...args: unknown[]) {
      inflated.push(this.name);
      return original.apply(this, args);
    };
    try {
      const doc = await readHwpx(packed, createHwpReadContext());
      expect(texts(doc)).toEqual(['Hello']);
    } finally {
      proto.async = original;
    }
    expect(inflated).not.toContain('mimetype');
  });

  it('caps inflation by the bytes produced, not the declared size', async () => {
    const zip = new JSZip();
    zip.file('big.xml', new Uint8Array(1 << 20));
    zip.file('small.xml', 'ok');
    const loaded = await JSZip.loadAsync(await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' }));
    const big = loaded.file('big.xml')!;
    // A lying header: claim the entry is tiny.
    (big as unknown as { _data: { uncompressedSize: number } })._data.uncompressedSize = 10;
    await expect(readEntryCapped(big, 64 << 10, 'XML part')).rejects.toMatchObject({ code: 'limit' });
    const small = await readEntryCapped(loaded.file('small.xml')!, 64 << 10, 'XML part');
    expect(new TextDecoder().decode(small)).toBe('ok');
  });

  it('finds sections without content.hpf, ordered numerically', async () => {
    const sections = Array.from({ length: 11 }, (_, i) => para(`s${i}`));
    const doc = await readHwpx(await createHwpx({ sections, noContentHpf: true }), createHwpReadContext());
    expect(texts(doc)).toEqual(sections.map((_, i) => `s${i}`));
  });

  it('falls back to header version when version.xml is absent', async () => {
    const doc = await readHwpx(await createHwpx({ xmlVersion: null }), createHwpReadContext());
    expect(doc.version).toBe('1.5');
  });

  it('rejects non-zip input and zips that are not HWPX', async () => {
    await expect(readHwpx(new Uint8Array([1, 2, 3, 4]).buffer, createHwpReadContext())).rejects.toMatchObject({
      code: 'invalid',
    });
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    zip.file('content.opf', '<package/>');
    const buf = await zip.generateAsync({ type: 'arraybuffer' });
    const err = await readHwpx(buf, createHwpReadContext()).catch((e) => e);
    expect(err).toBeInstanceOf(HwpImportError);
    expect(err.code).toBe('invalid');
  });

  it('rejects malformed header XML as invalid', async () => {
    const buf = await createHwpx({ headerXml: '<hh:head><unclosed>' });
    await expect(readHwpx(buf, createHwpReadContext())).rejects.toMatchObject({ code: 'invalid' });
  });

  it('rejects password-protected packages', async () => {
    const manifestXml = `<?xml version="1.0"?><odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><odf:file-entry full-path="Contents/section0.xml" media-type="application/xml"><odf:encryption-data checksum-type="sha256" checksum="x"><odf:algorithm algorithm-name="aes256-cbc"/></odf:encryption-data></odf:file-entry></odf:manifest>`;
    const buf = await createHwpx({ manifestXml, headerXml: 'binary garbage \u0001\u0002' });
    await expect(readHwpx(buf, createHwpReadContext())).rejects.toMatchObject({ code: 'encrypted' });
  });

  it('reads master pages a section references, skipping dangling refs', async () => {
    const secPr =
      '<hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:secPr>' +
      '<hp:masterPage idRef="masterpage0"/><hp:masterPage idRef="missing"/><hp:masterPage idRef="masterpage1"/>' +
      '</hp:secPr><hp:t>Body</hp:t></hp:run></hp:p>';
    const doc = await readHwpx(
      await createHwpx({
        sections: [secPr],
        masterPages: {
          masterpage0: masterPageXml('masterpage0', 'BOTH', para('Notice')),
          masterpage1: masterPageXml('masterpage1', 'LAST_PAGE', para('End')),
        },
      }),
      createHwpReadContext(),
    );
    const pages = doc.sections[0].masterPages ?? [];
    expect(pages.map((m) => [m.apply, m.pageSpecific])).toEqual([
      ['both', undefined],
      ['both', true],
    ]);
    const first = pages[0].paragraphs[0].inlines[0];
    expect(first.kind === 'text' && first.text).toBe('Notice');
  });

  it('never reads a non-XML part as a master page', async () => {
    const secPr =
      '<hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:secPr>' +
      '<hp:masterPage idRef="img"/></hp:secPr><hp:t>Body</hp:t></hp:run></hp:p>';
    // A large blob: inflating it as XML would show in the byte budget.
    const blob = new Uint8Array(200_000).fill(65);
    const read = async (body: string) => {
      const ctx = createHwpReadContext();
      const doc = await readHwpx(
        await createHwpx({ sections: [body], binData: { img: { path: 'BinData/image1.png', bytes: blob } } }),
        ctx,
      );
      return { doc, bytes: ctx.totalBytes };
    };
    const withRef = await read(secPr);
    const without = await read(para('Body'));
    expect(withRef.doc.sections[0].masterPages ?? []).toEqual([]);
    expect(withRef.bytes - without.bytes).toBeLessThan(1_000);
  });

  describe('master page references', () => {
    const secPrWith = (ids: string[]) =>
      '<hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:secPr>' +
      ids.map((id) => `<hp:masterPage idRef="${id}"/>`).join('') +
      '</hp:secPr><hp:t>Body</hp:t></hp:run></hp:p>';

    it('reads a part referenced many times once', async () => {
      // A 20 KB part read per reference would cost ~10 MB for 500 refs.
      const part = masterPageXml('m0', 'BOTH', para('x'.repeat(20_000)));
      const read = async (refs: string[]) => {
        const ctx = createHwpReadContext();
        const doc = await readHwpx(
          await createHwpx({ sections: [secPrWith(refs)], masterPages: { m0: part } }),
          ctx,
        );
        return { doc, ctx };
      };
      const many = await read(Array(500).fill('m0'));
      const once = await read(['m0']);
      expect(many.doc.sections[0].masterPages).toHaveLength(1);
      expect(many.ctx.report.masterPagesDropped).toBe(0);
      // Only the longer section part accounts for the difference.
      expect(many.ctx.totalBytes - once.ctx.totalBytes).toBeLessThan(part.length);
    });

    it('reads at most maxMasterPages parts per section and counts the rest', async () => {
      const ids = ['m0', 'm1', 'm2', 'm3'];
      const ctx = createHwpReadContext({ maxMasterPages: 2 });
      const doc = await readHwpx(
        await createHwpx({
          sections: [secPrWith(ids)],
          masterPages: Object.fromEntries(ids.map((id) => [id, masterPageXml(id, 'BOTH', para(id))])),
        }),
        ctx,
      );
      const pages = doc.sections[0].masterPages ?? [];
      expect(pages.map((m) => m.paragraphs[0].inlines[0])).toMatchObject([{ text: 'm0' }, { text: 'm1' }]);
      expect(ctx.report.masterPagesDropped).toBe(2);
    });

    it('propagates a tripped limit from a master page part', async () => {
      const big = masterPageXml('m0', 'BOTH', para('x'.repeat(4096)));
      const buf = await createHwpx({ sections: [secPrWith(['m0'])], masterPages: { m0: big } });
      const small = masterPageXml('m0', 'BOTH', para('x'));
      const ok = await createHwpx({ sections: [secPrWith(['m0'])], masterPages: { m0: small } });
      // Section and header parts fit; only the master page exceeds the cap.
      await expect(readHwpx(ok, createHwpReadContext({ maxXmlBytes: 4000 }))).resolves.toBeDefined();
      await expect(readHwpx(buf, createHwpReadContext({ maxXmlBytes: 4000 }))).rejects.toMatchObject({
        code: 'limit',
      });
    });

    it('skips a malformed master page part', async () => {
      const doc = await readHwpx(
        await createHwpx({
          sections: [secPrWith(['bad', 'm0'])],
          masterPages: {
            bad: '<?xml version="1.0"?><masterPage><unclosed',
            m0: masterPageXml('m0', 'BOTH', para('Notice')),
          },
        }),
        createHwpReadContext(),
      );
      const pages = doc.sections[0].masterPages ?? [];
      expect(pages.map((m) => m.paragraphs[0].inlines[0])).toMatchObject([{ text: 'Notice' }]);
      expect(doc.sections[0].paragraphs.length).toBeGreaterThan(0);
    });
  });

  it('enforces the zip entry count limit', async () => {
    const extraFiles: Record<string, string> = {};
    for (let i = 0; i < 20; i++) extraFiles[`junk/${i}.txt`] = 'x';
    const buf = await createHwpx({ extraFiles });
    await expect(readHwpx(buf, createHwpReadContext({ maxEntries: 10 }))).rejects.toMatchObject({ code: 'limit' });
  });

  it('enforces the XML part size limit', async () => {
    const big = para('x'.repeat(5000));
    const buf = await createHwpx({ sections: [big] });
    await expect(readHwpx(buf, createHwpReadContext({ maxXmlBytes: 4000 }))).rejects.toMatchObject({ code: 'limit' });
  });

  it('accounts decompressed XML bytes against the total budget', async () => {
    const ctx = createHwpReadContext();
    await readHwpx(await createHwpx(), ctx);
    expect(ctx.totalBytes).toBeGreaterThan(0);
    const tight = createHwpReadContext({ maxTotalBytes: 100 });
    await expect(readHwpx(await createHwpx(), tight)).rejects.toMatchObject({ code: 'limit' });
  });
});
