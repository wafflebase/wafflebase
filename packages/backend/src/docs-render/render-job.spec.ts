import {
  createBlock,
  PdfFonts,
  planFill,
  type Document,
  type FieldList,
} from '@wafflebase/docs';
import type { RenderEngine } from './render-engine';
import { RenderJobRunner } from './render-job';

const measurer = {} as never;

function docWith(text: string): Document {
  const block = createBlock('paragraph');
  block.inlines = [{ text, style: {} }];
  return { blocks: [block] };
}

function engine(over: Partial<RenderEngine> = {}) {
  return {
    planFill: jest.fn(),
    prepareMeasurer: jest.fn().mockResolvedValue(measurer),
    measureDocument: jest.fn().mockReturnValue({ pages: 2, rowHeights: [10] }),
    exportPdf: jest.fn().mockResolvedValue(new Uint8Array([1])),
    disposeMeasureCache: jest.fn(),
    missingGlyphs: jest.fn().mockReturnValue([]),
    ...over,
  };
}

describe('RenderJobRunner', () => {
  it('plans a fill with the layout the PDF uses', async () => {
    const doc = docWith('');
    const list = {
      lines: { name: { block: doc.blocks[0].id, parts: [], fontSize: 10 } },
    } as unknown as FieldList;
    const outcome = { ok: false, errors: [] };
    const fake = engine({
      planFill: jest.fn((d, _list, _values, _options, measure) => {
        expect(measure(d, new Set(['p']))).toEqual({
          pages: 2,
          rowHeights: [10],
        });
        return outcome as never;
      }),
    });
    const values = { name: '홍길동' };
    const options = { overwrite: true };
    await expect(
      new RenderJobRunner({}, fake).run({
        kind: 'fill',
        doc,
        list,
        values,
        options,
      }),
    ).resolves.toBe(outcome);
    expect(fake.planFill).toHaveBeenCalledWith(
      doc,
      list,
      values,
      options,
      expect.any(Function),
    );
    expect(fake.measureDocument).toHaveBeenCalledWith(
      doc,
      measurer,
      new Set(['p']),
    );
    expect(fake.disposeMeasureCache).toHaveBeenCalledWith(measurer);
    // Fonts are chosen as if the empty line already held Korean text.
    const prepared = (
      fake.prepareMeasurer as jest.MockedFunction<
        RenderEngine['prepareMeasurer']
      >
    ).mock.calls[0][0];
    expect(prepared.blocks[0].inlines[0].text).toBe('가');
    expect(doc.blocks[0].inlines[0].text).toBe('');
  });

  it('fails the job when the layout and the document disagree', async () => {
    const block = { ...createBlock('paragraph'), id: 'a' };
    const doc: Document = { blocks: [block] };
    const list = {
      version: 1,
      lines: { a: { block: 'a', parts: [{ gap: '' }], fontSize: 10 } },
      fields: [
        { id: 'a', label: 'a', type: 'text', slots: [{ line: 'a', gap: 0 }] },
      ],
    } as unknown as FieldList;
    const run = (rowHeights: number[]) =>
      new RenderJobRunner(
        {},
        engine({
          planFill,
          measureDocument: jest
            .fn()
            .mockReturnValue({ pages: 1, rowHeights, lines: new Map() }),
        }),
      ).run({ kind: 'fill', doc, list, values: { a: '답' }, options: {} });
    await expect(run([])).resolves.toMatchObject({ ok: true });
    // Not an outcome with `errors`: the agent could do nothing about it.
    await expect(run([10])).rejects.toThrow('table rows');
  });

  it('reports what the PDF could not show', async () => {
    const images = new Map([
      ['good', new Uint8Array([1, 2])],
      ['bad', new Uint8Array([3])],
    ]);
    const fake = engine({
      exportPdf: jest.fn(async (_doc, options = {}) => {
        const blob = await options.imageFetcher!('good');
        expect(new Uint8Array(await blob.arrayBuffer())).toEqual(
          images.get('good'),
        );
        await expect(
          options.imageFetcher!('https://example.com/x.png'),
        ).rejects.toThrow();
        options.onImageError!('https://example.com/x.png', new Error());
        options.onImageError!('bad', new Error());
        expect(options.metadata).toEqual({ title: '제목' });
        options.onProgress!(0, 4, 'images');
        options.onProgress!(0, 2, 'pages');
        return new Uint8Array([9]);
      }),
      missingGlyphs: jest.fn().mockReturnValue(['𠀋', '☃']),
    });
    const pdf = await new RenderJobRunner({}, fake).run({
      kind: 'pdf',
      doc: docWith('x'),
      title: '제목',
      images,
    });
    expect(pdf).toEqual({
      bytes: new Uint8Array([9]),
      pages: 2,
      problems: [
        '1 image(s) could not be read.',
        'No font has these characters: 𠀋 ☃',
      ],
    });
  });

  it('never fetches a font it has no file for', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const fake = engine({
      exportPdf: jest.fn(async (_doc, options = {}) => {
        await expect(options.fonts!.load('sc-sans')).rejects.toThrow();
        return new Uint8Array();
      }),
    });
    await new RenderJobRunner({}, fake).run({
      kind: 'pdf',
      doc: docWith('x'),
      title: '',
      images: new Map(),
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(fake.exportPdf).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ fonts: expect.any(PdfFonts) as PdfFonts }),
    );
    fetchSpy.mockRestore();
  });
});
