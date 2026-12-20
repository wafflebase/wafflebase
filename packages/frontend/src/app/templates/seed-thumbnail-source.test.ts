// @vitest-environment dom-free
import { describe, expect, it } from 'vitest';
import { getWorksheetCell, parseRef, type Worksheet } from '@wafflebase/sheets';
import type { ConnectorElement, SlidesDocument } from '@wafflebase/slides';
import { boardRootToSlidesDocument } from '@/components/history/snapshot-adapters';
import type { YorkieBoardRoot } from '@/types/board-document';
import {
  seedThumbnailSource,
  seedWorksheet,
  type SeedContent,
} from './seed-thumbnail-source';

/** A catalog-shaped sheet seed: a header row, a formula, a frozen header. */
const SHEET_SEED = {
  kind: 'sheet',
  tabName: 'Budget',
  frozenRows: 1,
  cells: {
    A1: { v: 'Category', s: { b: true, bg: '#F1F3F4' } },
    B1: { v: 'Planned', s: { b: true, al: 'right' } },
    A2: { v: 'Rent' },
    B2: { v: '1500' },
    C10: { f: '=SUM(B2:B8)', v: '1500' },
  },
} as const;

/** A catalog-shaped board root: a section, a sticky, a text, a connector. */
const BOARD_ROOT = {
  meta: { title: 'Flow' },
  elements: [
    {
      id: 'sec-1',
      type: 'shape',
      frame: { x: 0, y: 0, w: 600, h: 400, rotation: 0 },
      data: {
        kind: 'rect',
        fill: { kind: 'srgb', value: '#E6F4EA' },
        stroke: { color: '#34A853', width: 2 },
        section: { title: 'Ideas' },
      },
    },
    {
      id: 'sticky-1',
      type: 'shape',
      frame: { x: 40, y: 80, w: 180, h: 180, rotation: 0 },
      data: {
        kind: 'roundRect',
        fill: { kind: 'srgb', value: '#FFF8B8' },
        text: {
          autofit: 'shrink',
          verticalAnchor: 'middle',
          blocks: [
            {
              id: 'sticky-1-p',
              type: 'paragraph',
              style: { alignment: 'center' },
              inlines: [{ text: 'Idea', style: { fontSize: 18 } }],
            },
          ],
        },
      },
    },
    {
      id: 'text-1',
      type: 'text',
      frame: { x: 320, y: 80, w: 200, h: 48, rotation: 0 },
      data: {
        blocks: [
          {
            id: 'text-1-p',
            type: 'paragraph',
            style: {},
            inlines: [{ text: 'Next step', style: { bold: true } }],
          },
        ],
      },
    },
    {
      id: 'conn-1',
      type: 'connector',
      frame: { x: 220, y: 104, w: 100, h: 66, rotation: 0 },
      routing: 'elbow',
      start: { kind: 'attached', elementId: 'sticky-1', siteIndex: 1 },
      end: { kind: 'attached', elementId: 'text-1', siteIndex: 3 },
      arrowheads: { end: { kind: 'triangle', size: 'md' } },
    },
  ],
} as unknown as Partial<YorkieBoardRoot>;

function cellAt(ws: Worksheet, a1: string) {
  return getWorksheetCell(ws, parseRef(a1));
}

describe('seedWorksheet', () => {
  it('writes A1-keyed cells, their styles and the frozen rows', () => {
    const ws = seedWorksheet(SHEET_SEED);
    expect(ws.frozenRows).toBe(1);
    expect(cellAt(ws, 'A1')).toMatchObject({
      v: 'Category',
      s: { b: true, bg: '#F1F3F4' },
    });
    expect(cellAt(ws, 'B1')?.s).toMatchObject({ al: 'right' });
    expect(cellAt(ws, 'B2')?.v).toBe('1500');
    expect(cellAt(ws, 'C10')).toMatchObject({ f: '=SUM(B2:B8)', v: '1500' });
    // Nothing lands where the seed wrote nothing.
    expect(cellAt(ws, 'A3')).toBeUndefined();
    expect(cellAt(ws, 'C2')).toBeUndefined();
  });

  it('leaves a seed without frozenRows unfrozen', () => {
    expect(seedWorksheet({ cells: { A1: { v: 'x' } } }).frozenRows).toBe(0);
  });
});

describe('boardRootToSlidesDocument on a board seed root', () => {
  const doc: SlidesDocument = boardRootToSlidesDocument(BOARD_ROOT);
  const elements = doc.slides[0].elements;

  it('keeps every element id, in order, with its frame', () => {
    expect(doc.slides).toHaveLength(1);
    expect(elements.map((e) => e.id)).toEqual([
      'sec-1',
      'sticky-1',
      'text-1',
      'conn-1',
    ]);
    for (const el of elements) {
      const seeded = BOARD_ROOT.elements!.find((e) => e.id === el.id)!;
      expect(el.frame).toEqual(seeded.frame);
    }
    expect(doc.meta.title).toBe('Flow');
  });

  it('keeps the connector bound to the sticky and the text', () => {
    const conn = elements.find((e) => e.id === 'conn-1') as ConnectorElement;
    expect(conn.type).toBe('connector');
    expect(conn.start).toEqual({
      kind: 'attached',
      elementId: 'sticky-1',
      siteIndex: 1,
    });
    expect(conn.end).toEqual({
      kind: 'attached',
      elementId: 'text-1',
      siteIndex: 3,
    });
  });
});

describe('seedThumbnailSource', () => {
  it('hands a sheet seed over as its worksheet', () => {
    const source = seedThumbnailSource(SHEET_SEED as unknown as SeedContent);
    expect(source.kind).toBe('sheet');
    if (source.kind !== 'sheet') return;
    expect(cellAt(source.worksheet, 'A1')?.v).toBe('Category');
    expect(source.worksheet.frozenRows).toBe(1);
  });

  it('hands a board seed over as its synthesized deck', () => {
    const source = seedThumbnailSource({ kind: 'board', root: BOARD_ROOT });
    expect(source.kind).toBe('board');
    if (source.kind !== 'board') return;
    expect(source.document.slides[0].elements.map((e) => e.id)).toContain(
      'conn-1',
    );
  });

  it('still reports a doc seed unsupported', () => {
    expect(seedThumbnailSource({ kind: 'doc' })).toEqual({
      kind: 'unsupported',
      reason: 'no model-driven thumbnail renderer for "doc" yet',
    });
  });
});
