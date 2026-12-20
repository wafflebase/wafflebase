// @vitest-environment dom-free
import { describe, expect, it } from 'vitest';
import { MemDocStore, type Document as DocsDocument } from '@wafflebase/docs';
import {
  getWorksheetCell,
  MemStore,
  parseRef,
  resolveConditionalFormatStyleAt,
  type Worksheet,
} from '@wafflebase/sheets';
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

/** A catalog-shaped doc seed: a title, a heading, a list, a header, styles. */
const DOC_SEED: DocsDocument = {
  blocks: [
    {
      id: 'b-title',
      type: 'title',
      inlines: [{ text: 'Product Requirements', style: {} }],
      style: { alignment: 'left', lineHeight: 1.15, marginTop: 0, marginBottom: 8, textIndent: 0, marginLeft: 0 },
    },
    {
      id: 'b-h1',
      type: 'heading',
      headingLevel: 1,
      inlines: [{ text: 'Goals', style: { bold: true } }],
      style: { alignment: 'left', lineHeight: 1.15, marginTop: 12, marginBottom: 4, textIndent: 0, marginLeft: 0 },
    },
    {
      id: 'b-li',
      type: 'list-item',
      listKind: 'unordered',
      listLevel: 0,
      inlines: [{ text: 'Ship the beta', style: {} }],
      style: { alignment: 'left', lineHeight: 1.15, marginTop: 0, marginBottom: 0, textIndent: 0, marginLeft: 0 },
    },
  ],
  header: {
    marginFromEdge: 48,
    blocks: [
      {
        id: 'b-hdr',
        type: 'paragraph',
        inlines: [{ text: 'Draft', style: { italic: true } }],
        style: { alignment: 'right', lineHeight: 1.15, marginTop: 0, marginBottom: 0, textIndent: 0, marginLeft: 0 },
      },
    ],
  },
  styles: { 'heading-1': { inline: { color: '#1A73E8' } } },
};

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

  /** A status column: widths by position, a rule over a formula column. */
  const STATUS_SEED = {
    cells: {
      A1: { v: 'Item' },
      B1: { v: 'Status' },
      B2: { f: '=IF(1>0,"Reorder","OK")', v: 'Reorder' },
      B3: { f: '=IF(0>1,"Reorder","OK")', v: 'OK' },
    },
    colWidths: { '1': 180, '2': 90 },
    conditionalFormats: [
      {
        id: 'cf-status',
        ranges: [[{ r: 2, c: 2 }, { r: 200, c: 2 }]],
        op: 'textContains',
        value: 'Reorder',
        style: { bg: '#F8DADC' },
      },
    ],
  } as Parameters<typeof seedWorksheet>[0];

  it('writes column widths and conditional formats as the worksheet stores them', () => {
    const ws = seedWorksheet(STATUS_SEED);
    expect(ws.colWidths).toEqual({ '1': 180, '2': 90 });
    expect(ws.conditionalFormats).toEqual(STATUS_SEED.conditionalFormats);
    // A copy, not the seed's own objects: the renderer must not be able to
    // reach back into the catalogue it was handed.
    expect(ws.conditionalFormats![0]).not.toBe(
      STATUS_SEED.conditionalFormats![0],
    );
  });

  it('reaches the renderer: the store sizes the columns and colours the rule', async () => {
    // What `renderSheetThumbnail` does with the worksheet: load a MemStore.
    const store = new MemStore();
    store.load(seedWorksheet(STATUS_SEED));
    expect([...(await store.getDimensionSizes('column'))]).toEqual([
      [1, 180],
      [2, 90],
    ]);
    const rules = await store.getConditionalFormats();
    const ws = seedWorksheet(STATUS_SEED);
    // The rule matches the formula's cached value, so the preview is
    // coloured before anything recalculates.
    expect(
      resolveConditionalFormatStyleAt(rules, 2, 2, cellAt(ws, 'B2')),
    ).toEqual({ bg: '#F8DADC' });
    expect(
      resolveConditionalFormatStyleAt(rules, 3, 2, cellAt(ws, 'B3')),
    ).toBeUndefined();
  });

  it('gives a seed without widths or rules the empty worksheet defaults', () => {
    const ws = seedWorksheet({ cells: { A1: { v: 'x' } } });
    expect(ws.colWidths).toEqual({});
    expect(ws.conditionalFormats).toEqual([]);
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
    expect(source.worksheet.colWidths).toEqual({});
  });

  it('hands a board seed over as its synthesized deck', () => {
    const source = seedThumbnailSource({ kind: 'board', root: BOARD_ROOT });
    expect(source.kind).toBe('board');
    if (source.kind !== 'board') return;
    expect(source.document.slides[0].elements.map((e) => e.id)).toContain(
      'conn-1',
    );
  });

  it('hands a doc seed over as the document the editor opens', () => {
    const source = seedThumbnailSource({ kind: 'doc', document: DOC_SEED });
    expect(source.kind).toBe('doc');
    if (source.kind !== 'doc') return;
    // What `renderDocThumbnail` mounts the editor over: the store reads the
    // seed back whole — blocks, page setup, header and named styles.
    expect(new MemDocStore(source.document).getDocument()).toEqual(DOC_SEED);
  });

  it('reports a kind with no renderer unsupported', () => {
    expect(seedThumbnailSource({ kind: 'pdf' })).toEqual({
      kind: 'unsupported',
      reason: 'no model-driven thumbnail renderer for "pdf" yet',
    });
  });
});
