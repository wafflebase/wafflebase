import { describe, expect, it } from 'vitest';
import type { ConnectorElement, Element, Frame } from '@wafflebase/slides';
import { buildStickyInit } from '../model/sticky';
import { buildSectionInit } from '../model/section';
import { buildTextBoxInit } from './text';
import { buildShapeInit, textBlocks } from './shapes';
import { facingSiteIndex, planConnector } from './connectors';
import { planContentEdits, planDelete, resolveFillColor } from './edits';
import { plainText, summarizeBoard } from './summary';

const sticky = (id: string, x: number, y: number, text = id): Element =>
  ({ ...buildStickyInit('#FFF8B8', { x: x + 90, y: y + 90 }, { text }), id }) as Element;
const shape = (id: string, kind: Parameters<typeof buildShapeInit>[0], f: Omit<Frame, 'rotation'>, text = id) =>
  ({ ...buildShapeInit(kind, f, { text }), id }) as Element;
const section = (id: string, f: Omit<Frame, 'rotation'>, locked = false): Element => {
  const el = { ...buildSectionInit(f, { title: id }), id } as Element;
  if (locked) (el as unknown as { data: { section: { locked?: boolean } } }).data.section.locked = true;
  return el;
};
const data = (el: Element) => (el as unknown as { data: Record<string, unknown> }).data;

describe('buildShapeInit', () => {
  it('builds a filled, bordered shape with centred, middle-anchored text', () => {
    const el = shape('a', 'diamond', { x: 10, y: 20, w: 200, h: 100 }, 'Ship?');
    expect(el.frame).toEqual({ x: 10, y: 20, w: 200, h: 100, rotation: 0 });
    expect(data(el)).toMatchObject({
      kind: 'diamond',
      fill: { kind: 'srgb', value: '#FFFFFF' },
      stroke: { width: 2 },
      text: { verticalAnchor: 'middle', autofit: 'shrink' },
    });
    expect(plainText(el)).toBe('Ship?');
    expect(summarizeBoard([el])[0].kind).toBe('shape');
  });

  it('splits lines into paragraphs and applies run overrides', () => {
    const blocks = textBlocks('one\ntwo', undefined, { bold: true, color: '#112233', alignment: 'center' });
    expect(blocks).toHaveLength(2);
    expect(blocks[1].inlines[0]).toMatchObject({ text: 'two', style: { bold: true, color: '#112233' } });
    expect(blocks[0].style).toMatchObject({ alignment: 'center' });
    expect(blocks[0].id).not.toBe(blocks[1].id);
  });
});

describe('planConnector', () => {
  const a = shape('a', 'rect', { x: 0, y: 0, w: 200, h: 100 });
  const b = shape('b', 'rect', { x: 500, y: 0, w: 200, h: 100 });
  const c = shape('c', 'ellipse', { x: 0, y: 400, w: 200, h: 100 });

  it('glues both ends at the sides that face each other, with a computed frame', () => {
    const plan = planConnector([a, b], 'a', 'b', { label: 'yes' });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const conn = { ...plan.init, id: 'x' } as ConnectorElement;
    // Four-cardinal list is [N, E, S, W]: a's east side to b's west side.
    expect(conn.start).toEqual({ kind: 'attached', elementId: 'a', siteIndex: 1 });
    expect(conn.end).toEqual({ kind: 'attached', elementId: 'b', siteIndex: 3 });
    expect(conn.arrowheads).toEqual({ end: { kind: 'triangle', size: 'md' } });
    // Edge to edge (plus a little stroke padding), not centre to centre.
    expect(Math.abs(conn.frame.x - 200)).toBeLessThan(5);
    expect(Math.abs(conn.frame.w - 300)).toBeLessThan(10);
    expect(plainText(conn)).toBe('yes');
    const summary = summarizeBoard([a, b, conn]);
    expect(summary[2]).toMatchObject({ kind: 'connector', from: 'a', to: 'b' });
  });

  it('resolves the facing side against the shape’s own site list (ellipse)', () => {
    // Below a: a's south side; c (ellipse, 8 sites) faces north.
    expect(facingSiteIndex(a, c.frame)).toBe(2);
    const north = facingSiteIndex(c, a.frame);
    const plan = planConnector([a, c], 'a', 'c', { arrows: 'both', routing: 'elbow', dashed: true });
    expect(plan.ok && (plan.init as ConnectorElement).end).toEqual({
      kind: 'attached',
      elementId: 'c',
      siteIndex: north,
    });
    expect(plan.ok && (plan.init as ConnectorElement).arrowheads.start).toBeDefined();
    expect(plan.ok && (plan.init as ConnectorElement).stroke).toMatchObject({ dash: 'dashed' });
  });

  it('refuses unknown ends, a self loop and a connector end', () => {
    expect(planConnector([a], 'a', 'zz')).toEqual({ ok: false, reason: 'not_found', ids: ['zz'] });
    expect(planConnector([a], 'a', 'a')).toEqual({ ok: false, reason: 'self', ids: ['a'] });
    const p = planConnector([a, b], 'a', 'b');
    const conn = { ...(p.ok ? p.init : {}), id: 'k' } as Element;
    expect(planConnector([a, b, conn], 'a', 'k')).toEqual({ ok: false, reason: 'connector', ids: ['k'] });
  });
});

describe('planContentEdits', () => {
  it('retexts and recolours stickies, shapes, text, sections and connectors', () => {
    const s = sticky('s', 0, 0, 'old');
    const sh = shape('sh', 'rect', { x: 400, y: 0, w: 200, h: 100 });
    const t = { ...buildTextBoxInit('Title', { x: 0, y: 400 }, { fontSize: 40 }), id: 't' } as Element;
    const sec = section('sec', { x: 1000, y: 1000, w: 400, h: 400 });
    const p = planConnector([s, sh], 's', 'sh');
    const conn = { ...(p.ok ? p.init : {}), id: 'c' } as Element;
    const plan = planContentEdits(
      [s, sh, t, sec, conn],
      [
        { id: 's', text: 'new', color: 'blue' },
        { id: 'sh', color: '#abcdef' },
        { id: 't', text: 'Heading\nline 2', color: '#A93F48' },
        { id: 'sec', text: ' Lane ', color: 'green' },
        { id: 'c', text: 'calls', color: '#000000' },
      ],
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const w = (id: string) => Object.fromEntries(plan.writes.get(id)!.map((x) => [x.path.join('.'), x.value]));
    expect(w('s')['data.fill']).toEqual({ kind: 'srgb', value: '#C7E5FF' });
    expect(JSON.stringify(w('s')['data.text.blocks'])).toContain('"new"');
    expect(w('sh')).toEqual({ 'data.fill': { kind: 'srgb', value: '#ABCDEF' } });
    const blocks = w('t')['data.blocks'] as { inlines: { text: string; style: Record<string, unknown> }[] }[];
    expect(blocks.map((b) => b.inlines[0].text)).toEqual(['Heading', 'line 2']);
    // The existing run style (size 40) is kept; the colour applied.
    expect(blocks[1].inlines[0].style).toMatchObject({ fontSize: 40, color: '#A93F48' });
    expect(w('sec')['data.section.title']).toBe('Lane');
    expect(w('sec')['data.fill']).toEqual({ kind: 'srgb', value: '#DCFCE7' });
    expect(JSON.stringify(w('c').label)).toContain('calls');
    expect(w('c').stroke).toMatchObject({ color: '#000000', width: 2 });
  });

  it('clears a connector label with empty text', () => {
    const a = sticky('a', 0, 0);
    const b = sticky('b', 600, 0);
    const p = planConnector([a, b], 'a', 'b', { label: 'x' });
    const conn = { ...(p.ok ? p.init : {}), id: 'c' } as Element;
    const plan = planContentEdits([a, b, conn], [{ id: 'c', text: '' }]);
    expect(plan.ok && plan.writes.get('c')).toEqual([{ path: ['label'], value: undefined }]);
  });

  it('refuses unknown, duplicate, locked, unsupported and bad colours', () => {
    const s = sticky('s', 0, 0);
    const sec = section('sec', { x: 1000, y: 1000, w: 400, h: 400 }, true);
    const inside = sticky('in', 1050, 1050);
    const img = { id: 'img', type: 'image', frame: { x: 0, y: 900, w: 10, h: 10, rotation: 0 }, data: { src: 'x' } } as unknown as Element;
    const els = [s, sec, inside, img];
    expect(planContentEdits(els, [{ id: 'zz', text: 'a' }])).toMatchObject({ ok: false, reason: 'not_found' });
    expect(planContentEdits(els, [{ id: 's', text: 'a' }, { id: 's', color: 'blue' }])).toMatchObject({ reason: 'duplicate' });
    expect(planContentEdits(els, [{ id: 'in', text: 'a' }])).toMatchObject({ reason: 'locked', ids: ['in'] });
    expect(planContentEdits(els, [{ id: 'img', text: 'a' }])).toMatchObject({ reason: 'unsupported' });
    expect(planContentEdits(els, [{ id: 's', color: 'teal' }])).toMatchObject({ reason: 'bad_color' });
  });

  it('resolves palette names and hex', () => {
    expect(resolveFillColor('Yellow')).toBe('#FFF8B8');
    expect(resolveFillColor('#a93f48')).toBe('#A93F48');
    expect(resolveFillColor('red')).toBeUndefined();
  });
});

describe('planDelete', () => {
  it('removes elements and frees connector ends glued to them where they were', () => {
    const a = sticky('a', 0, 0);
    const b = sticky('b', 600, 0);
    const p = planConnector([a, b], 'a', 'b');
    const conn = { ...(p.ok ? p.init : {}), id: 'c' } as ConnectorElement;
    const plan = planDelete([a, b, conn], ['b']);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.removed).toEqual(['b']);
    expect(plan.detached).toHaveLength(1);
    expect(plan.detached[0].start).toEqual(conn.start);
    expect(plan.detached[0].end).toEqual({ kind: 'free', x: 600, y: 90 });
    // Deleting the connector too leaves nothing to detach.
    const both = planDelete([a, b, conn], ['b', 'c']);
    expect(both.ok && both.detached).toEqual([]);
  });

  it('refuses unknown, duplicate and locked ids', () => {
    const sec = section('sec', { x: 0, y: 0, w: 400, h: 400 }, true);
    const inside = sticky('in', 40, 40);
    expect(planDelete([sec, inside], ['zz'])).toEqual({ ok: false, reason: 'not_found', ids: ['zz'] });
    expect(planDelete([sec, inside], ['sec', 'sec'])).toMatchObject({ reason: 'duplicate' });
    expect(planDelete([sec, inside], ['in'])).toMatchObject({ reason: 'locked', ids: ['in'] });
  });
});
