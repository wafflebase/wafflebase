import {
  buildHwp3,
  type DrawObjSpec,
} from '../../../../docs/test/import/hwp/helpers/hwp3-builder';
import { walkBlocks } from './content-json';
import { assetSkeletons, importForm } from './import-form';
import { validateSeedProvenance } from './provenance';
import type { TemplateSeed } from './types';

/** An arrow as in the 처리절차 chart of a form. */
const ARROW: DrawObjSpec = {
  type: 1,
  options: 0,
  width: 350,
  height: 0,
  lineStyle: 1,
  lineWidth: 8,
  arrowEnd: 1,
};
/** An arc, whose place the file does not tell. */
const ARC: DrawObjSpec = { type: 4, width: 350, height: 350 };

const imported = async (...objects: DrawObjSpec[]) =>
  importForm(
    new Uint8Array(
      buildHwp3({
        paragraphs: objects.map((object) => ({
          items: [{ drawing: { width: 350, height: 40, objects: [object] } }],
        })),
      }),
    ),
  );
const picturesOf = ({
  document,
}: Awaited<ReturnType<typeof importForm>>): string[] => {
  const out: string[] = [];
  walkBlocks(document.blocks, ({ inlines }) => {
    for (const { style } of inlines) {
      const { image } = style as { image?: { src: string } };
      if (image) out.push(image.src);
    }
  });
  return out;
};

describe('importForm', () => {
  it('draws the arrows of a form, alike ones with the same bytes', async () => {
    const form = await imported(ARROW, ARROW);
    const [first, second, ...rest] = picturesOf(form);
    expect(first).toMatch(/^data:image\/png;base64,iVBOR/);
    expect(first.length).toBeLessThan(2000);
    expect([second, rest]).toEqual([first, []]);
    expect(form.notices).toEqual([]);
    const again = await imported(ARROW);
    expect(picturesOf(again)).toEqual([first]);
  });

  it('lists each picture that provenance.json must', async () => {
    const { document, drawn } = await imported(ARROW, ARROW);
    const assets = assetSkeletons(document, drawn, '2026-12-31');
    expect(assets).toHaveLength(1);
    expect(assets[0].modifications).toContain('converted to PNG');
    const problems = (list: typeof assets) =>
      validateSeedProvenance({
        slug: 'a.ko',
        content: { kind: 'doc', document },
        assets: list,
      } as TemplateSeed);
    expect(problems([])).toEqual([expect.stringContaining('no assets entry')]);
    const complete = {
      sourceUrl: 'https://www.law.go.kr/',
      license: 'LicenseRef-KR-Copyright-Act-Art7',
      author: '법제처',
    };
    expect(problems([{ ...assets[0], ...complete }])).toEqual([]);
  });

  it('leaves out a drawing it can not draw, with a notice', async () => {
    const form = await imported(ARC);
    expect(picturesOf(form)).toEqual([]);
    expect(form.notices).toEqual(['{"kind":"shapes","count":1}']);
    expect(assetSkeletons(form.document, form.drawn, '')).toEqual([]);
  });
});
