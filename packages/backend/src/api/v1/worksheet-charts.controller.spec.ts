import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import yorkie, { Document as YorkieDocument } from '@yorkie-js/sdk';
import { createSpreadsheetDocument } from '@wafflebase/sheets';
import type { SheetChart, SpreadsheetDocument } from '@wafflebase/sheets';
import { ApiV1WorksheetChartsController } from './worksheet-charts.controller';

const WS = 'ws-1';
const DOC = 'doc-1';
const CHART = {
  id: 'chart-1',
  type: 'bar',
  sourceTabId: 'tab-1',
  sourceRange: 'A1:B5',
  anchor: 'D2',
  offsetX: 0,
  offsetY: 0,
  width: 400,
  height: 300,
};

describe('ApiV1WorksheetChartsController', () => {
  let controller: ApiV1WorksheetChartsController;
  let root: SpreadsheetDocument;
  let withDocument: jest.Mock;
  let documentService: { getDocumentOrThrow: jest.Mock };

  beforeEach(() => {
    root = createSpreadsheetDocument();
    const doc = {
      getRoot: () => root,
      update: (fn: (r: SpreadsheetDocument) => void) => fn(root),
    };
    withDocument = jest.fn((_id: string, cb: (d: typeof doc) => unknown) =>
      Promise.resolve(cb(doc)),
    );
    documentService = {
      getDocumentOrThrow: jest
        .fn()
        .mockResolvedValue({ id: DOC, workspaceId: WS, type: 'sheet' }),
    };
    controller = new ApiV1WorksheetChartsController(
      { withDocument } as never,
      documentService as never,
    );
  });

  it('stores and returns charts; PUT replaces the collection', async () => {
    await controller.setCharts(WS, DOC, 'tab-1', { charts: [CHART] });
    let res = await controller.getCharts(WS, DOC, 'tab-1');
    expect(res.charts).toHaveLength(1);
    expect(res.charts[0]).toMatchObject({ id: 'chart-1', type: 'bar' });

    await controller.setCharts(WS, DOC, 'tab-1', {
      charts: [{ ...CHART, id: 'chart-2', type: 'line' }],
    });
    res = await controller.getCharts(WS, DOC, 'tab-1');
    expect(res.charts).toHaveLength(1);
    expect(res.charts[0].id).toBe('chart-2');
  });

  it('an empty list clears all charts', async () => {
    await controller.setCharts(WS, DOC, 'tab-1', { charts: [CHART] });
    await controller.setCharts(WS, DOC, 'tab-1', { charts: [] });
    const res = await controller.getCharts(WS, DOC, 'tab-1');
    expect(res.charts).toHaveLength(0);
  });

  it('rejects an invalid chart before opening the doc', async () => {
    await expect(
      controller.setCharts(WS, DOC, 'tab-1', {
        charts: [{ ...CHART, type: 'radar' }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(withDocument).not.toHaveBeenCalled();
  });

  it('rejects charts on a non-sheet document', async () => {
    documentService.getDocumentOrThrow.mockResolvedValue({
      id: DOC,
      workspaceId: WS,
      type: 'doc',
    });
    await expect(controller.getCharts(WS, DOC, 'tab-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

/**
 * The suite above drives a plain `createSpreadsheetDocument()` object, which is
 * never a Yorkie proxy — so it cannot see the serialisation this controller
 * actually has to survive in production. A real (offline) `yorkie.Document`
 * can: `doc.update` alone builds the CRDT and hands back proxies, no server
 * needed. A shallow spread of a chart proxy leaves `seriesColumns` as an array
 * proxy whose `CRDTArray.toJSON()` throws inside `res.json()`.
 */
describe('ApiV1WorksheetChartsController over a real Yorkie document', () => {
  let controller: ApiV1WorksheetChartsController;
  let doc: YorkieDocument<SpreadsheetDocument>;

  beforeEach(() => {
    doc = new yorkie.Document<SpreadsheetDocument>(
      `sheet-charts-test-${Date.now()}-${Math.random()}`,
    );
    doc.update((root) => {
      const initial = createSpreadsheetDocument();
      root.tabs = initial.tabs;
      root.tabOrder = initial.tabOrder;
      root.sheets = initial.sheets;
    });
    const withDocument = jest.fn(
      (_id: string, cb: (d: typeof doc) => unknown) => Promise.resolve(cb(doc)),
    );
    controller = new ApiV1WorksheetChartsController(
      { withDocument } as never,
      {
        getDocumentOrThrow: jest
          .fn()
          .mockResolvedValue({ id: DOC, workspaceId: WS, type: 'sheet' }),
      } as never,
    );
  });

  it('returns a nested seriesColumns as a real array that JSON.stringify survives', async () => {
    await controller.setCharts(WS, DOC, 'tab-1', {
      charts: [{ ...CHART, seriesColumns: ['B', 'C'] }],
    });

    const res = await controller.getCharts(WS, DOC, 'tab-1');

    expect(res.charts).toHaveLength(1);
    expect(Array.isArray(res.charts[0].seriesColumns)).toBe(true);
    expect(res.charts[0].seriesColumns).toEqual(['B', 'C']);
    // The production failure: `res.json()` serialises the response, and a
    // leaked array proxy throws "value.toJSON is not a function" here.
    const serialized = JSON.parse(JSON.stringify(res)) as {
      charts: SheetChart[];
    };
    expect(serialized.charts[0]).toMatchObject({
      ...CHART,
      seriesColumns: ['B', 'C'],
    });
  });

  const STYLED: SheetChart = {
    ...(CHART as SheetChart),
    title: 'Sales',
    seriesColumns: ['B', 'C'],
    dataLabels: { content: ['value', 'percent'], text: { size: 9 } },
    valueAxis: { min: 0, max: 100, text: { bold: true } },
    seriesStyles: {
      B: { color: '#ff0000', points: { 'c:Q1%2E5': { color: '#00ff00' } } },
    },
  };

  it('accepts back what it returned, options included', async () => {
    await controller.setCharts(WS, DOC, 'tab-1', { charts: [STYLED] });
    const first = await controller.getCharts(WS, DOC, 'tab-1');
    expect(first.charts).toEqual([STYLED]);
    await controller.setCharts(WS, DOC, 'tab-1', first);
    expect((await controller.getCharts(WS, DOC, 'tab-1')).charts).toEqual([
      STYLED,
    ]);
  });

  it('PATCH cannot add points without end', async () => {
    await controller.setCharts(WS, DOC, 'tab-1', { charts: [CHART] });
    const patch = (series: string, count = 1000) => ({
      chart: {
        seriesStyles: {
          [series]: {
            points: Object.fromEntries(
              Array.from({ length: count }, (_, i) => [`c:${i}`, { explode: 1 }]),
            ),
          },
        },
      },
    });
    await controller.updateChart(WS, DOC, 'tab-1', 'chart-1', patch('B'));
    await controller.updateChart(WS, DOC, 'tab-1', 'chart-1', patch('C'));
    const size = doc.createChangePack().getChangeSize();
    await expect(
      controller.updateChart(WS, DOC, 'tab-1', 'chart-1', patch('D', 1)),
    ).rejects.toThrow(/at most 2000 points/);
    expect(doc.createChangePack().getChangeSize()).toBe(size);
    await expect(
      controller.updateChart(WS, DOC, 'tab-1', 'chart-1', {
        chart: { title: 'Still editable' },
      }),
    ).resolves.toMatchObject({ chart: { title: 'Still editable' } });
  });

  it('PATCH cannot add series without end', async () => {
    await controller.setCharts(WS, DOC, 'tab-1', { charts: [CHART] });
    const patch = (from: number, count: number) => ({
      chart: {
        seriesStyles: Object.fromEntries(
          Array.from({ length: count }, (_, i) => [
            String(from + i),
            { smooth: true },
          ]),
        ),
      },
    });
    await controller.updateChart(WS, DOC, 'tab-1', 'chart-1', patch(1, 100));
    await expect(
      controller.updateChart(WS, DOC, 'tab-1', 'chart-1', patch(101, 1)),
    ).rejects.toThrow(/at most 100 series/);
  });

  it('an unknown chart leaves no change on the document', async () => {
    await controller.setCharts(WS, DOC, 'tab-1', { charts: [CHART] });
    const size = doc.createChangePack().getChangeSize();
    await expect(
      controller.updateChart(WS, DOC, 'tab-1', 'nope', { chart: { title: 'x' } }),
    ).rejects.toThrow();
    await expect(
      controller.deleteChart(WS, DOC, 'tab-1', 'nope'),
    ).rejects.toThrow();
    expect(doc.createChangePack().getChangeSize()).toBe(size);
  });

  it('PATCH changes the fields given, down to nested ones', async () => {
    const other = { ...CHART, id: 'chart-2' };
    await controller.setCharts(WS, DOC, 'tab-1', { charts: [STYLED, other] });

    const res = await controller.updateChart(WS, DOC, 'tab-1', 'chart-1', {
      chart: {
        type: 'line',
        title: null,
        lineColumns: ['c'],
        dataLabels: { content: ['series'] },
        valueAxis: { max: null, text: { italic: true } },
        rightAxis: { title: 'Rate' },
        seriesStyles: {
          B: { points: { 'c:Q1%2E5': null, 'c:Q2': { explode: 5 } } },
          C: { dash: 'dot' },
        },
      },
    });

    const untitled: Partial<SheetChart> = { ...STYLED };
    delete untitled.title;
    const expected = {
      ...untitled,
      type: 'line',
      lineColumns: ['C'],
      dataLabels: { content: ['series'], text: { size: 9 } },
      valueAxis: { min: 0, text: { bold: true, italic: true } },
      rightAxis: { title: 'Rate' },
      seriesStyles: {
        B: { color: '#ff0000', points: { 'c:Q2': { explode: 5 } } },
        C: { dash: 'dot' },
      },
    };
    // Through JSON, as the response goes: a leaked proxy would not survive.
    expect(JSON.parse(JSON.stringify(res))).toEqual({ chart: expected });
    const { charts } = await controller.getCharts(WS, DOC, 'tab-1');
    expect(charts).toEqual([expected, other]);
  });

  it('PATCH that changes nothing leaves the document as it is', async () => {
    await controller.setCharts(WS, DOC, 'tab-1', { charts: [STYLED] });
    const before = doc.createChangePack().getChangeSize();
    await controller.updateChart(WS, DOC, 'tab-1', 'chart-1', {
      chart: { title: 'Sales', valueAxis: { min: 0 }, subtitle: null },
    });
    expect(doc.createChangePack().getChangeSize()).toBe(before);
  });

  it('DELETE removes one chart', async () => {
    const other = { ...CHART, id: 'chart-2' };
    await controller.setCharts(WS, DOC, 'tab-1', { charts: [STYLED, other] });
    await expect(
      controller.deleteChart(WS, DOC, 'tab-1', 'chart-1'),
    ).resolves.toEqual({ id: 'chart-1', deleted: true });
    const { charts } = await controller.getCharts(WS, DOC, 'tab-1');
    expect(charts).toEqual([other]);
  });

  // `toJSON` is a name the proxy answers with a function.
  it.each([
    ['tab-1', 'chart-9'],
    ['tab-1', 'toJSON'],
    ['nope', 'chart-1'],
  ])('answers 404 for %s/%s', async (tabId, chartId) => {
    await controller.setCharts(WS, DOC, 'tab-1', { charts: [STYLED] });
    await expect(
      controller.updateChart(WS, DOC, tabId, chartId, { chart: {} }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      controller.deleteChart(WS, DOC, tabId, chartId),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('answers 404 on a tab that never had a chart', async () => {
    await expect(
      controller.deleteChart(WS, DOC, 'tab-1', 'chart-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

/**
 * POST appends one chart inside a single update, so an agent adding a chart
 * never reads the collection and PUTs it back (which would drop a chart a
 * collaborator added in between).
 */
describe('ApiV1WorksheetChartsController.addChart', () => {
  let controller: ApiV1WorksheetChartsController;
  let root: SpreadsheetDocument;
  let withDocument: jest.Mock;

  beforeEach(() => {
    root = createSpreadsheetDocument();
    const doc = {
      getRoot: () => root,
      update: (fn: (r: SpreadsheetDocument) => void) => fn(root),
    };
    withDocument = jest.fn((_id: string, cb: (d: typeof doc) => unknown) =>
      Promise.resolve(cb(doc)),
    );
    controller = new ApiV1WorksheetChartsController(
      { withDocument } as never,
      {
        getDocumentOrThrow: jest
          .fn()
          .mockResolvedValue({ id: DOC, workspaceId: WS, type: 'sheet' }),
      } as never,
    );
  });

  it('adds a chart and keeps the existing ones', async () => {
    await controller.setCharts(WS, DOC, 'tab-1', { charts: [CHART] });
    const res = await controller.addChart(WS, DOC, 'tab-1', {
      chart: { ...CHART, id: 'chart-2', type: 'line' },
    });
    expect(res.chart).toMatchObject({ id: 'chart-2', type: 'line' });
    const all = await controller.getCharts(WS, DOC, 'tab-1');
    expect(all.charts.map((c) => c.id).sort()).toEqual(['chart-1', 'chart-2']);
  });

  it('adds the first chart to a tab with none', async () => {
    await controller.addChart(WS, DOC, 'tab-1', { chart: CHART });
    const all = await controller.getCharts(WS, DOC, 'tab-1');
    expect(all.charts).toHaveLength(1);
  });

  it('refuses a duplicate id with 409', async () => {
    await controller.setCharts(WS, DOC, 'tab-1', { charts: [CHART] });
    await expect(
      controller.addChart(WS, DOC, 'tab-1', { chart: CHART }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects an invalid or missing chart before opening the doc', async () => {
    await expect(
      controller.addChart(WS, DOC, 'tab-1', {
        chart: { ...CHART, type: 'radar' },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.addChart(WS, DOC, 'tab-1', {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(withDocument).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown tab', async () => {
    await expect(
      controller.addChart(WS, DOC, 'nope', { chart: CHART }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
