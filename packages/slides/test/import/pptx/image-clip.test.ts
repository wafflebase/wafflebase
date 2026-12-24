// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { imageToXml } from '../../../src/export/pptx/image';
import { parseImageClip } from '../../../src/import/pptx/image-clip';
import { parseXml } from '../../../src/import/pptx/xml';
import type { ImageElement } from '../../../src/model/element';

const NS =
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

const spPr = (geom: string) =>
  parseXml(`<p:spPr ${NS}>${geom}</p:spPr>`).documentElement;
const poly = (...pts: [number, number][]) =>
  `<a:custGeom><a:pathLst><a:path w="200" h="100">${pts
    .map(([x, y], i) => {
      const tag = i === 0 ? 'moveTo' : 'lnTo';
      return `<a:${tag}><a:pt x="${x}" y="${y}"/></a:${tag}>`;
    })
    .join('')}<a:close/></a:path></a:pathLst></a:custGeom>`;

describe('parseImageClip', () => {
  it.each([
    ['prst rect', '<a:prstGeom prst="rect"/>'],
    ['four-corner custGeom', poly([0, 0], [200, 0], [200, 100], [0, 100], [0, 0])],
    ['no geometry', ''],
  ])('has no clip for %s', (_, geom) => {
    expect(parseImageClip(spPr(geom))).toBeUndefined();
  });

  it('keeps a diamond, and a bow-tie through the frame corners', () => {
    const diamond = parseImageClip(spPr(poly([100, 0], [200, 50], [100, 100], [0, 50])));
    expect(diamond?.kind).toBe('freeform');
    expect(diamond?.path?.commands[1]).toEqual({ c: 'L', x: 1, y: 0.5 });
    const bowTie = poly([0, 0], [200, 100], [200, 0], [0, 100]);
    expect(parseImageClip(spPr(bowTie))?.kind).toBe('freeform');
  });

  it('keeps a preset outline with its adjustments', () => {
    const geom =
      '<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 30000"/></a:avLst></a:prstGeom>';
    expect(parseImageClip(spPr(geom))).toEqual({ kind: 'roundRect', adjustments: [30000] });
  });

  it.each([
    { kind: 'ellipse' },
    { kind: 'roundRect', adjustments: [30000] },
    {
      kind: 'freeform',
      path: {
        commands: [{ c: 'M', x: 0.5, y: 0 }, { c: 'L', x: 1, y: 1 }, { c: 'L', x: 0, y: 1 }, { c: 'Z' }],
        rule: 'evenodd',
      },
    },
  ] as ImageElement['data']['clip'][])('round-trips %j through export', (clip) => {
    const xml = imageToXml(
      {
        id: 'i',
        type: 'image',
        frame: { x: 0, y: 0, w: 100, h: 100, rotation: 0 },
        data: { src: 's', clip },
      },
      'rId1',
    );
    const pic = parseXml(`<root ${NS}>${xml}</root>`).documentElement.firstElementChild!;
    const out = Array.from(pic.children).find((c) => c.localName === 'spPr');
    expect(parseImageClip(out)).toEqual(clip);
  });
});
