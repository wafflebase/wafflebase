// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { HwpImporter, HwpImportError } from '../../../src/import/hwp/index.js';
import { safeHref } from '../../../src/import/hwp/hwp-to-document.js';
import { buildHwp5, minimalDocInfo } from './helpers/hwp5-builder.js';
import { ctrl, encodeTree, para as hwp5Para, rec, TAG, W } from './helpers/hwp5-body-builder.js';
import { createHwpx, para } from './helpers/hwpx-builder.js';

/**
 * End-to-end: bytes → reader → mapper → Document through the public entry
 * both consumers (frontend upload queue, CLI) call.
 */

const POS_INLINE = '<hp:pos treatAsChar="1" vertRelTo="PARA" horzRelTo="PARA"/>';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const BMP = new Uint8Array(26).fill(0, 2);
BMP.set([0x42, 0x4d]);
BMP.set([12, 0, 0, 0, 2, 0, 1, 0], 14); // BITMAPCOREHEADER, 2 × 1 px

function run(inner: string): string {
  return `<hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0">${inner}</hp:run></hp:p>`;
}

function link(id: string, target: string, label: string): string {
  return (
    `<hp:ctrl><hp:fieldBegin id="${id}" type="HYPERLINK" name=""><hp:parameters cnt="1" name="">` +
    `<hp:stringParam name="Path">${target}</hp:stringParam></hp:parameters></hp:fieldBegin></hp:ctrl>` +
    `<hp:t>${label}</hp:t><hp:ctrl><hp:fieldEnd beginIDRef="${id}"/></hp:ctrl>`
  );
}

function pic(binId: string): string {
  return (
    `<hp:pic id="1" reverse="0"><hp:orgSz width="7200" height="7200"/>` +
    `<hc:img binaryItemIDRef="${binId}" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/>` +
    `<hp:sz width="7200" height="7200"/>${POS_INLINE}</hp:pic>`
  );
}

type Inline = { text: string; style: { href?: string; image?: { src: string } } };
const inlinesOf = (blocks: { inlines: Inline[] }[]) => blocks.flatMap((b) => b.inlines);

describe('page margins of a later section', () => {
  const margins = (doc: { blocks: { type: string; style: { pageTop?: number; pageBottom?: number } }[] }) =>
    doc.blocks.filter(({ type }) => type !== 'page-break').map(({ style }) => [style.pageTop, style.pageBottom]);
  const expected = [[undefined, undefined], [60, 40]];

  it('come from the section definition of HWPX', async () => {
    const body = (text: string, top: number, header: number) => run(
      `<hp:secPr><hp:pagePr landscape="WIDELY" width="59528" height="84188"><hp:margin left="7500" right="7500" gutter="0" top="${top}" header="${header}" bottom="2000" footer="1000"/></hp:pagePr></hp:secPr><hp:t>${text}</hp:t>`,
    );
    const { document, report } = await HwpImporter.import(await createHwpx({ sections: [body('a', 1500, 0), body('b', 3000, 1500)] }));
    expect(margins(document)).toEqual(expected);
    expect(report.sectionsMerged).toBe(0);
  });

  it('come from the section definition of HWP 5', async () => {
    const body = (text: string, top: number, header: number) => {
      const pageDef = new W();
      for (const v of [59528, 84188, 7500, 7500, top, 2000, header, 1000, 0, 0]) pageDef.u32(v);
      return encodeTree([hwp5Para([{ ctrl: 2, id: 'secd' }, text], {
        controls: [ctrl('secd', new W().zeros(24).done(), [rec(TAG.PAGE_DEF, pageDef.done())])],
      })]);
    };
    const { document, report } = await HwpImporter.import(buildHwp5({
      docInfo: minimalDocInfo(), sections: [body('a', 1500, 0), body('b', 3000, 1500)],
    }));
    expect(margins(document)).toEqual(expected);
    expect(report.sectionsMerged).toBe(0);
  });
});

describe('HwpImporter.import', () => {
  it('imports an HWPX package into a Document with images and safe links', async () => {
    const buf = await createHwpx({
      sections: [
        para('제목'),
        run(
          link('1', 'https://example.com/a', 'web') +
            link('2', 'javascript:alert(1)', 'script') +
            link('3', 'www.example.org', 'bare') +
            link('4', 'java&#9;script:alert(1)', 'tabbed'),
        ),
        run(pic('image1') + pic('image2')),
      ],
      binData: {
        image1: { path: 'BinData/image1.png', bytes: PNG },
        image2: { path: 'BinData/image2.bmp', bytes: BMP, mediaType: 'image/bmp' },
      },
    });
    const uploads: string[] = [];
    const progress: [number, number][] = [];
    const convertImage = vi.fn(async () => ({ bytes: PNG, mime: 'image/png' }));
    const { document, report, format } = await HwpImporter.import(buf, {
      imageUploader: async (blob, name) => {
        uploads.push(`${name}:${blob.type}`);
        return `https://img/${uploads.length}`;
      },
      onProgress: (done, total) => progress.push([done, total]),
      convertImage,
    });

    expect(format).toBe('hwpx');
    const inlines = inlinesOf(document.blocks as unknown as { inlines: Inline[] }[]);
    expect(inlines.map((i) => i.text).join('')).toContain('제목');
    const hrefOf = (label: string) => inlines.find((i) => i.text === label)?.style.href;
    expect(hrefOf('web')).toBe('https://example.com/a');
    expect(hrefOf('script')).toBeUndefined();
    expect(hrefOf('bare')).toBe('http://www.example.org');
    expect(hrefOf('tabbed')).toBeUndefined();

    // PNG passes through; BMP goes through the converter, then uploads as PNG.
    expect(convertImage).toHaveBeenCalledWith(expect.any(Uint8Array), 'image/bmp');
    expect(uploads).toEqual(['image1.png:image/png', 'image2.png:image/png']);
    expect(inlines.filter((i) => i.style.image).map((i) => i.style.image!.src)).toEqual([
      'https://img/1',
      'https://img/2',
    ]);
    expect(progress[0]).toEqual([0, 2]);
    expect(progress.at(-1)).toEqual([2, 2]);
    expect(report.notices()).toEqual([]);
  });

  it('rejects input that is not a Hangul document', async () => {
    const err = await HwpImporter.import(new TextEncoder().encode('plain text').buffer).catch((e) => e);
    expect(err).toBeInstanceOf(HwpImportError);
    expect(err.code).toBe('invalid');
  });
});

describe('safeHref', () => {
  it.each([
    ['https://a.kr/x?y=1', 'https://a.kr/x?y=1'],
    ['  mailto:a@b.kr ', 'mailto:a@b.kr'],
    ['tel:+82-2-123', 'tel:+82-2-123'],
    ['www.korea.kr', 'http://www.korea.kr'],
    ['javascript:alert(1)', undefined],
    ['JaVaScRiPt:alert(1)', undefined],
    ['vbscript:msgbox', undefined],
    ['data:text/html,<b>', undefined],
    ['java\tscript:alert(1)', undefined],
    ['file:///C:/x.hwp', undefined],
    ['C:\\docs\\a.hwp', undefined],
    ['#bookmark', undefined],
    ['', undefined],
    [undefined, undefined],
  ])('%j → %j', (input, expected) => {
    expect(safeHref(input)).toBe(expected);
  });
});
