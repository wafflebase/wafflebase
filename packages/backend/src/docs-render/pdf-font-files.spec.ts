import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { bundle, FONTS } from '../../scripts/bundle-pdf-fonts.cjs';
import { missingPdfFonts, pdfFontDir, pdfFontSources } from './pdf-font-files';
import { WorkerDocsRenderer } from './worker-docs-renderer';

describe('PDF font files', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'pdf-fonts-'));
  });
  afterEach(() => rmSync(dir, { recursive: true }));

  const files = FONTS.map((font) => path.basename(font.url));

  it('bundles every Korean face the renderer asks for', () => {
    expect(missingPdfFonts(dir).sort()).toEqual([...files].sort());
    for (const file of files) writeFileSync(path.join(dir, file), 'font');
    expect(missingPdfFonts(dir)).toEqual([]);
  });

  it('pins the same files the browser export downloads', () => {
    const source = readFileSync(
      path.join(__dirname, '../../../docs/src/export/pdf-fonts.ts'),
      'utf8',
    );
    for (const { url } of FONTS) expect(source).toContain(url);
  });

  it('reads the Korean faces from the directory and the symbols from npm', async () => {
    writeFileSync(path.join(dir, 'NotoSansKR-Regular.otf'), 'font');
    const sources = pdfFontSources(dir);
    expect(Buffer.from(await sources['kr-sans-regular']!()).toString()).toBe(
      'font',
    );
    for (const key of ['symbols-2', 'symbols', 'math'] as const) {
      expect((await sources[key]!()).byteLength).toBeGreaterThan(100_000);
    }
  });

  it('takes PDF_FONT_DIR, else a directory of the package', () => {
    expect(pdfFontDir({ PDF_FONT_DIR: '/fonts' })).toBe('/fonts');
    expect(pdfFontDir({})).toBe(path.join(__dirname, '../../.pdf-fonts'));
  });

  it('refuses to render without them, naming the command', async () => {
    const before = process.env.PDF_FONT_DIR;
    process.env.PDF_FONT_DIR = dir;
    const renderer = new WorkerDocsRenderer();
    if (before === undefined) delete process.env.PDF_FONT_DIR;
    else process.env.PDF_FONT_DIR = before;
    const refusal: unknown = expect.objectContaining({
      code: 'PDF_FONTS_MISSING',
      message: expect.stringContaining('fonts:pdf') as string,
    });
    await expect(renderer.exportPdf({ blocks: [] }, '')).rejects.toEqual(
      refusal,
    );
    await expect(
      renderer.planFill({ blocks: [] }, {} as never, {}, {}),
    ).rejects.toEqual(refusal);
    await renderer.onModuleDestroy();
  });

  describe('bundle script', () => {
    const bytes = Buffer.from('a font');
    const font = {
      url: 'https://fonts.test/A.otf',
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
    const answer = (body: Buffer) =>
      jest.fn(() => Promise.resolve(new Response(new Uint8Array(body))));

    it('puts a checked file in place and does not download it again', async () => {
      const fetch = answer(bytes);
      await bundle(dir, { fonts: [font], fetch });
      await bundle(dir, { fonts: [font], fetch });
      expect(readFileSync(path.join(dir, 'A.otf'))).toEqual(bytes);
      expect(readdirSync(dir)).toEqual(['A.otf']);
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('refuses a file with another checksum', async () => {
      await expect(
        bundle(dir, { fonts: [font], fetch: answer(Buffer.from('other')) }),
      ).rejects.toThrow('SHA-256');
      expect(existsSync(path.join(dir, 'A.otf'))).toBe(false);
    });
  });
});
