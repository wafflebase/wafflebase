import { describe, expect, it } from 'vitest';
import { normalizeDeckFonts } from '../../src/model/deck-fonts';
import { collectFontUsage } from '../../src/model/font-usage';
import { migrateDocument } from '../../src/model/migrate';

describe('deck font families', () => {
  const src = '/fonts/0b9f3f0e-1111-4222-8333-444455556666.ttf';
  const kept = (family: string) => normalizeDeckFonts([{ family, src }]).length === 1;

  it.each(['Inter', ' INTER ', '"Inter"', '\\49nter', 'JetBrains  Mono', 'Fraunces', 'system-ui', 'a;b', '  '])(
    'refuses %j, which could redraw the app',
    (family) => expect(kept(family)).toBe(false),
  );

  it.each(['Canva Sans', 'Inter Tight', '나눔고딕', 'TT Norms (Bold)', 'Inter Bold'])('keeps %j', (family) =>
    expect(kept(family)).toBe(true),
  );
});

describe('malformed layout decoration', () => {
  const frame = { x: 0, y: 0, w: 10, h: 10, rotation: 0 };
  const read = (staticElements: unknown) => migrateDocument({ layouts: [{ id: 'l', staticElements }] });

  it('drops what no reader could walk and keeps the rest', () => {
    const shape = { id: 'ok', type: 'shape', frame, data: { kind: 'rect' } };
    const doc = read([
      null,
      { id: 'a', type: 'group', frame },
      { id: 'b', type: 'text', frame, data: {} },
      { id: 'c', type: 'shape', data: { kind: 'rect' } },
      { id: 'd', type: 'connector', frame },
      { id: 'i', type: 'image', frame, data: {} },
      { id: 'e', type: 'table', frame, data: { columnWidths: [1], rows: [{}] } },
      { id: 'g', type: 'group', frame, data: { children: [shape, { type: 'group', frame }] } },
      shape,
    ]);
    const kept = doc.layouts[0].staticElements;
    expect(kept.map((e) => e.id)).toEqual(['g', 'ok']);
    expect(kept[0]).toMatchObject({ data: { children: [{ id: 'ok' }] } });
  });

  it('reads a list that is not one as empty', () => {
    const doc = read({ length: 1 });
    expect(doc.layouts[0].staticElements).toEqual([]);
    expect(() => collectFontUsage(doc)).not.toThrow();
  });
});
