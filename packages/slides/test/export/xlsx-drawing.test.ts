// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { serializeXlsxDrawingObject } from '../../src/export/xlsx-drawing';
import { pxToEmu } from '../../src/export/pptx/units';
import { parseXlsxDrawingObject } from '../../src/import/xlsx-drawing';
import type { ConnectorElement } from '../../src/model/connector';
import type { Element, GroupElement, ShapeElement, TextElement } from '../../src/model/element';

const srgb = (value: string) => ({ kind: 'srgb' as const, value });
const frame = (w: number, h: number, extra = {}) => ({ x: 0, y: 0, w, h, rotation: 0, ...extra });

function shape(overrides: Partial<ShapeElement['data']> = {}, box = frame(120, 80)): ShapeElement {
  return {
    id: 's1',
    type: 'shape',
    frame: box,
    data: {
      kind: 'roundRect',
      adjustments: [25_000],
      fill: srgb('#4472C4'),
      stroke: { color: srgb('#ED7D31'), width: 2, dash: 'dash' },
      ...overrides,
    },
  };
}

function blocks(text: string, style = {}): TextElement['data']['blocks'] {
  return [
    {
      id: 'b',
      type: 'paragraph',
      inlines: [{ text, style: { fontSize: 11, color: srgb('#FF0000'), bold: true, ...style } }],
      style: { alignment: 'center', lineHeight: 1.2, marginTop: 0, marginBottom: 0, textIndent: 0, marginLeft: 12 },
    },
  ] as TextElement['data']['blocks'];
}

/** The XML as an element, which fails on an undeclared prefix. */
function dom(xml: string | undefined): globalThis.Element {
  const doc = new DOMParser().parseFromString(xml ?? '', 'application/xml');
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  return doc.documentElement;
}

async function roundTrip(el: Element, rels = new Map()): Promise<Element> {
  const xml = serializeXlsxDrawingObject(el);
  dom(xml);
  expect(xml).not.toMatch(/<\/?p:/);
  const back = await parseXlsxDrawingObject({
    objectXml: xml!,
    drawingPartPath: 'xl/drawings/drawing1.xml',
    rels,
    readBytes: async () => undefined,
    width: el.frame.w,
    height: el.frame.h,
  });
  expect(back).not.toBeNull();
  return back!;
}

describe('serializeXlsxDrawingObject', () => {
  it('writes lengths in CSS px and leaves the scale of PPTX alone', () => {
    const root = dom(serializeXlsxDrawingObject(shape(), { name: 'Box "1"' }));
    expect(root.nodeName).toBe('xdr:sp');
    const ext = root.getElementsByTagName('a:ext')[0];
    expect([ext.getAttribute('cx'), ext.getAttribute('cy')]).toEqual(['1143000', '762000']);
    expect(root.getElementsByTagName('a:ln')[0].getAttribute('w')).toBe('19050');
    const properties = root.getElementsByTagName('xdr:cNvPr')[0];
    expect(properties.getAttribute('id')).toBe('1');
    expect(properties.getAttribute('name')).toBe('Box "1"');
    expect(pxToEmu(1)).toBe(6350);
  });

  it('round-trips a shape with text, rotation, flips and effects', async () => {
    const el = shape(
      {
        text: {
          blocks: blocks('Hi & <bye>'),
          autofit: 'none',
          verticalAnchor: 'middle',
          inset: { left: 9, top: 5, right: 7, bottom: 3 },
        },
        effects: { shadow: { color: srgb('#000000'), opacity: 0.5, blur: 4, distance: 3, angle: 0 } },
      },
      frame(120, 80, { rotation: Math.PI / 6, flipH: true, flipV: true }),
    );
    const back = await roundTrip(el);
    expect(back.frame).toMatchObject({ w: 120, h: 80, flipH: true, flipV: true });
    expect(back.frame.rotation).toBeCloseTo(Math.PI / 6, 5);
    if (back.type !== 'shape') throw new Error(back.type);
    expect(back.data).toMatchObject({
      kind: 'roundRect',
      adjustments: [25_000],
      fill: srgb('#4472C4'),
      stroke: { color: srgb('#ED7D31'), width: 2, dash: 'dash' },
      effects: { shadow: { opacity: 0.5, blur: 4, distance: 3 } },
      text: { verticalAnchor: 'middle', inset: { left: 9, top: 5, right: 7, bottom: 3 } },
    });
    const [block] = back.data.text!.blocks;
    expect(block.style.marginLeft).toBe(12);
    expect(block.inlines[0]).toMatchObject({
      text: 'Hi & <bye>',
      style: { fontSize: 11, bold: true, color: srgb('#FF0000') },
    });
  });

  it('round-trips a text box', async () => {
    const back = await roundTrip({
      id: 't1',
      type: 'text',
      frame: frame(200, 40),
      data: { blocks: blocks('Note\u0001'), autofit: 'none', fill: srgb('#FFFFFF') },
    } as TextElement);
    if (back.type !== 'text') throw new Error(back.type);
    expect(back.frame).toEqual(frame(200, 40));
    expect(back.data.blocks[0].inlines[0].text).toBe('Note');
    expect(back.data.fill).toEqual(srgb('#FFFFFF'));
  });

  it.each([
    ['down right', { x: 0, y: 0 }, { x: 90, y: 60 }],
    ['up left', { x: 90, y: 60 }, { x: 0, y: 0 }],
    ['down left', { x: 90, y: 0 }, { x: 0, y: 60 }],
  ])('keeps the direction of a connector that runs %s', async (_, start, end) => {
    const el: ConnectorElement = {
      id: 'c1',
      type: 'connector',
      frame: frame(90, 60),
      routing: 'straight',
      start: { kind: 'free', ...start },
      end: { kind: 'free', ...end },
      arrowheads: { end: { kind: 'triangle', size: 'md' } },
      stroke: { color: srgb('#112233'), width: 3 },
    };
    const back = await roundTrip(el);
    if (back.type !== 'connector') throw new Error(back.type);
    expect(back.start).toEqual({ kind: 'free', ...start });
    expect(back.end).toEqual({ kind: 'free', ...end });
    expect(back.stroke).toMatchObject({ color: srgb('#112233'), width: 3 });
    expect(back.arrowheads.end?.kind).toBe('triangle');
    expect(back.arrowheads.start).toBeUndefined();
  });

  it('round-trips a group resized since it was drawn', async () => {
    const child = shape({}, frame(50, 40, { x: 50, y: 60 }));
    const group: GroupElement = {
      id: 'g1',
      type: 'group',
      frame: frame(200, 100),
      data: { refSize: { w: 100, h: 100 }, children: [shape({}, frame(20, 20)), { ...child, id: 's2' }] },
    };
    const back = await roundTrip(group);
    if (back.type !== 'group') throw new Error(back.type);
    expect(back.frame).toEqual(frame(200, 100));
    const { refSize, children } = back.data;
    const second = children[1].frame;
    expect((second.x * 200) / refSize!.w).toBeCloseTo(100, 3);
    expect((second.w * 200) / refSize!.w).toBeCloseTo(100, 3);
    expect((second.y * 100) / refSize!.h).toBeCloseTo(60, 3);
  });

  it('numbers its objects from 1, and glues connectors by those numbers', () => {
    const connector: ConnectorElement = {
      id: 'c1',
      type: 'connector',
      frame: frame(60, 1),
      routing: 'straight',
      start: { kind: 'attached', elementId: 's1', siteIndex: 1 },
      end: { kind: 'free', x: 100, y: 10 },
      arrowheads: {},
      stroke: { color: srgb('#000000'), width: 1 },
    };
    const root = dom(
      serializeXlsxDrawingObject({
        id: 'g1',
        type: 'group',
        frame: frame(100, 20),
        data: { children: [connector, shape({ kind: 'rect' }, frame(20, 20))] },
      } as GroupElement),
    );
    const ids = Array.from(root.getElementsByTagName('xdr:cNvPr'), (el) => el.getAttribute('id'));
    expect(ids).toEqual(['1', '2', '3']);
    expect(root.getElementsByTagName('a:stCxn')[0].getAttribute('id')).toBe('3');
  });

  it.each(['https://bank.example@evil.example/', 'https://evil.exa\tmple/', 'javascript:alert(1)'])(
    'leaves out the link %j, but not its text',
    (href) => {
      const xml = serializeXlsxDrawingObject(shape({ text: { blocks: blocks('label', { href }) } }));
      expect(xml).toContain('label');
      expect(xml).not.toContain('hlinkClick');
    },
  );

  it('puts the address of a link where its relationship goes', () => {
    const href = 'https://example.com/?a=1&b=2';
    const xml = serializeXlsxDrawingObject(
      shape({ text: { blocks: [...blocks('x', { href }), ...blocks('y', { href: '#slide:next' })] } }),
    );
    const links = Array.from(dom(xml).getElementsByTagName('a:hlinkClick'), (el) => el.getAttribute('r:id'));
    expect(links).toEqual([href]);
  });

  it('writes nothing for what a drawing has no shape for', () => {
    const image = { id: 'i', type: 'image', frame: frame(9, 9), data: { src: 'x' } } as Element;
    const table = { id: 't', type: 'table', frame: frame(9, 9), data: {} } as unknown as Element;
    expect(serializeXlsxDrawingObject(image)).toBeUndefined();
    expect(
      serializeXlsxDrawingObject({
        id: 'g',
        type: 'group',
        frame: frame(9, 9),
        data: { children: [image, table] },
      } as GroupElement),
    ).toBeUndefined();
  });
});
