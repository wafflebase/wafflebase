import { chartPointKey, type SheetChart } from '@wafflebase/sheets';
import { runTool, TOOLS, type ToolDef } from './tools';
import { V1Client, V1Error } from './v1-client';

function def(name: string): ToolDef {
  const found = TOOLS.find((t) => t.name === name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
}

function fakeV1(routes: Record<string, unknown>) {
  const calls: Array<{ method: string; path: string; arg?: unknown }> = [];
  const respond =
    (method: string) =>
    (path: string, arg?: unknown): Promise<unknown> => {
      calls.push({ method, path, arg });
      const key = `${method} ${path}`;
      if (!(key in routes)) {
        return Promise.reject(new V1Error(404, `No route ${key}`));
      }
      const value = routes[key];
      if (value instanceof Error) return Promise.reject(value);
      return Promise.resolve(value);
    };
  const v1 = {
    workspaceId: 'ws-1',
    get: respond('GET'),
    post: respond('POST'),
    patch: respond('PATCH'),
    delete: respond('DELETE'),
    request: (method: string, path: string, opts?: { body?: unknown }) =>
      respond(method)(path, opts?.body),
  } as unknown as V1Client;
  return { v1, calls };
}

function text(result: {
  content: Array<{ type: string; text?: string }>;
}): string {
  return result.content.map((c) => c.text ?? '').join('\n');
}

const TABS = {
  'GET documents/d1/tabs': [
    { id: 'tab-1', name: 'Budget', type: 'sheet' },
    { id: 'tab-2', name: 'Data', type: 'sheet' },
  ],
};

const T1 = 'documents/d1/tabs/tab-1';

/** Run the input through the tool's zod schema first, as the MCP server does. */
/**
 * The collection is only ever appended to: no read of it and no PUT, which
 * would replace (and so lose) entries a collaborator added in between.
 */
function expectAppendOnly(
  calls: Array<{ method: string; path: string }>,
  path: string,
) {
  const touching = calls.filter((c) => c.path === path);
  expect(touching.map((c) => c.method)).toEqual(['POST']);
}

async function run(name: string, args: unknown, v1: V1Client) {
  const tool = def(name);
  return runTool(tool, tool.inputSchema.parse(args), { v1 });
}

describe('sheets_format_range', () => {
  it('appends one range-style patch through the POST route', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      [`POST ${T1}/range-styles`]: { rangeStyles: [] },
    });
    const result = await run(
      'sheets_format_range',
      {
        document_id: 'd1',
        range: 'a1:d1',
        bold: true,
        font_family: 'Roboto',
        font_size: 14,
        fill_color: '#fff2cc',
        align: 'center',
        number_format: 'currency',
        currency: 'USD',
        decimals: 2,
      },
      v1,
    );
    expect(result.isError).toBeUndefined();
    expectAppendOnly(calls, `${T1}/range-styles`);
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.arg).toEqual({
      rangeStyles: [
        {
          range: [
            { r: 1, c: 1 },
            { r: 1, c: 4 },
          ],
          style: {
            b: true,
            ff: 'Roboto',
            fs: 14,
            bg: '#fff2cc',
            al: 'center',
            nf: 'currency',
            cu: 'USD',
            dp: 2,
          },
        },
      ],
    });
    expect(result.structuredContent).toMatchObject({
      tab: { id: 'tab-1', name: 'Budget' },
      range: 'A1:D1',
    });
  });

  it('draws an outer border as one patch per edge', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      [`POST documents/d1/tabs/tab-2/range-styles`]: {},
    });
    await run(
      'sheets_format_range',
      { document_id: 'd1', tab_id: 'data', range: 'B2:C4', borders: 'outer' },
      v1,
    );
    expectAppendOnly(calls, 'documents/d1/tabs/tab-2/range-styles');
    const post = calls.find((c) => c.method === 'POST');
    expect((post?.arg as { rangeStyles: unknown[] }).rangeStyles).toEqual([
      {
        range: [
          { r: 2, c: 2 },
          { r: 2, c: 3 },
        ],
        style: { bt: true },
      },
      {
        range: [
          { r: 4, c: 2 },
          { r: 4, c: 3 },
        ],
        style: { bb: true },
      },
      {
        range: [
          { r: 2, c: 2 },
          { r: 4, c: 2 },
        ],
        style: { bl: true },
      },
      {
        range: [
          { r: 2, c: 3 },
          { r: 4, c: 3 },
        ],
        style: { br: true },
      },
    ]);
  });

  it('rejects a call with no formatting and never writes', async () => {
    const { v1, calls } = fakeV1({ ...TABS });
    const result = await runTool(
      def('sheets_format_range'),
      { document_id: 'd1', range: 'A1' },
      { v1 },
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/at least one/i);
    expect(calls).toHaveLength(0);
  });

  it('validates colors with the schema', () => {
    expect(() =>
      def('sheets_format_range').inputSchema.parse({
        document_id: 'd1',
        range: 'A1',
        text_color: 'red',
      }),
    ).toThrow();
  });
});

describe('sheets_set_dimensions', () => {
  it('sets widths by column letter, heights by row, and freeze in one call', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      [`PUT ${T1}/column-widths`]: {
        columnWidths: { '1': 160, '2': 90, '3': 90 },
      },
      [`PUT ${T1}/row-heights`]: { rowHeights: { '1': 32 } },
      [`PATCH ${T1}/freeze`]: { rows: 1, cols: 1 },
    });
    const result = await run(
      'sheets_set_dimensions',
      {
        document_id: 'd1',
        column_widths: { A: 160, 'B:C': 90 },
        row_heights: { '1': 32 },
        freeze_rows: 1,
        freeze_cols: 1,
      },
      v1,
    );
    expect(result.isError).toBeUndefined();
    const byPath = Object.fromEntries(
      calls.map((c) => [`${c.method} ${c.path}`, c.arg]),
    );
    expect(byPath[`PUT ${T1}/column-widths`]).toEqual({
      columnWidths: { '1': 160, '2': 90, '3': 90 },
    });
    expect(byPath[`PUT ${T1}/row-heights`]).toEqual({
      rowHeights: { '1': 32 },
    });
    expect(byPath[`PATCH ${T1}/freeze`]).toEqual({ rows: 1, cols: 1 });
    expect(result.structuredContent).toMatchObject({
      freeze: { rows: 1, cols: 1 },
    });
  });

  it('sends only the freeze axis given, without reading the other', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      [`PATCH ${T1}/freeze`]: { rows: 1, cols: 2 },
    });
    const result = await run(
      'sheets_set_dimensions',
      { document_id: 'd1', freeze_rows: 1 },
      v1,
    );
    const freezeCalls = calls.filter((c) => c.path === `${T1}/freeze`);
    expect(freezeCalls).toEqual([
      { method: 'PATCH', path: `${T1}/freeze`, arg: { rows: 1 } },
    ]);
    expect(result.structuredContent).toMatchObject({
      freeze: { rows: 1, cols: 2 },
    });
  });

  it('resets a size with null', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      [`PUT ${T1}/column-widths`]: { columnWidths: {} },
    });
    await run(
      'sheets_set_dimensions',
      { document_id: 'd1', column_widths: { d: null } },
      v1,
    );
    expect(calls.find((c) => c.method === 'PUT')?.arg).toEqual({
      columnWidths: { '4': null },
    });
  });

  it.each([
    ['row_heights', { '1:1000000': 20 }],
    ['column_widths', { 'A:XFD': 80 }],
    ['column_widths', { 'A:ALL': 80, 'ALM:XFD': 80 }],
  ])(
    'rejects a %s key range past the cap without expanding it',
    async (field, sizes) => {
      const { v1, calls } = fakeV1({ ...TABS });
      const push = jest.spyOn(Array.prototype, 'push');
      try {
        const result = await run(
          'sheets_set_dimensions',
          { document_id: 'd1', [field]: sizes },
          v1,
        );
        expect(result.isError).toBe(true);
        expect(text(result)).toMatch(/At most 1000/);
        // Rejected from the range's size, not after building it.
        expect(push.mock.calls.length).toBeLessThan(2000);
      } finally {
        push.mockRestore();
      }
      expect(calls.some((c) => c.method === 'PUT')).toBe(false);
    },
  );

  it('accepts a key range of exactly the cap', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      [`PUT ${T1}/row-heights`]: {},
    });
    const result = await run(
      'sheets_set_dimensions',
      { document_id: 'd1', row_heights: { '1:1000': 20 } },
      v1,
    );
    expect(result.isError).toBeUndefined();
    const body = calls.find((c) => c.method === 'PUT')?.arg as {
      rowHeights: Record<string, number>;
    };
    expect(Object.keys(body.rowHeights)).toHaveLength(1000);
  });

  it('counts overlapping key ranges once against the cap', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      [`PUT ${T1}/row-heights`]: {},
    });
    const result = await run(
      'sheets_set_dimensions',
      { document_id: 'd1', row_heights: { '1:600': 20, '500:1000': 30 } },
      v1,
    );
    expect(result.isError).toBeUndefined();
    const body = calls.find((c) => c.method === 'PUT')?.arg as {
      rowHeights: Record<string, number>;
    };
    expect(Object.keys(body.rowHeights)).toHaveLength(1000);
    expect(body.rowHeights['550']).toBe(30);
  });

  it('rejects a bad column key before writing', async () => {
    const { v1, calls } = fakeV1({ ...TABS });
    const result = await run(
      'sheets_set_dimensions',
      { document_id: 'd1', column_widths: { '1': 100 } },
      v1,
    );
    expect(result.isError).toBe(true);
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
  });

  it('rejects an empty call', async () => {
    const { v1 } = fakeV1({ ...TABS });
    const result = await run(
      'sheets_set_dimensions',
      { document_id: 'd1' },
      v1,
    );
    expect(result.isError).toBe(true);
  });
});

describe('tab tools', () => {
  it('sheets_add_tab creates a named tab and moves it into place', async () => {
    const { v1, calls } = fakeV1({
      'POST documents/d1/tabs': { id: 'tab-3', name: 'Summary', type: 'sheet' },
      'POST documents/d1/tabs/tab-3/reorder': { id: 'tab-3', index: 1 },
    });
    const result = await run(
      'sheets_add_tab',
      { document_id: 'd1', name: 'Summary', position: 1 },
      v1,
    );
    expect(calls[0]).toMatchObject({
      method: 'POST',
      path: 'documents/d1/tabs',
      arg: { name: 'Summary' },
    });
    expect(calls[1]).toMatchObject({ arg: { index: 1 } });
    expect(result.structuredContent).toEqual({
      id: 'tab-3',
      name: 'Summary',
      position: 1,
    });
  });

  it('sheets_rename_tab resolves the tab by name', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      'PATCH documents/d1/tabs/tab-2': {
        id: 'tab-2',
        name: 'Raw',
        type: 'sheet',
      },
    });
    await run(
      'sheets_rename_tab',
      { document_id: 'd1', tab_id: 'Data', name: 'Raw' },
      v1,
    );
    expect(calls.at(-1)).toMatchObject({
      method: 'PATCH',
      path: 'documents/d1/tabs/tab-2',
      arg: { name: 'Raw' },
    });
  });

  it('sheets_delete_tab deletes by id', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      'DELETE documents/d1/tabs/tab-2': {
        id: 'tab-2',
        name: 'Data',
        deleted: true,
      },
    });
    const result = await run(
      'sheets_delete_tab',
      { document_id: 'd1', tab_id: 'tab-2' },
      v1,
    );
    expect(result.isError).toBeUndefined();
    expect(calls.at(-1)).toMatchObject({
      method: 'DELETE',
      path: 'documents/d1/tabs/tab-2',
    });
  });

  it('sheets_delete_tab names the tabs on an unknown tab', async () => {
    const { v1, calls } = fakeV1({ ...TABS });
    const result = await run(
      'sheets_delete_tab',
      { document_id: 'd1', tab_id: 'Nope' },
      v1,
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Budget');
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
  });
});

describe('sheets_add_chart', () => {
  it('appends a chart beside its data through the POST route', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      [`POST ${T1}/charts`]: { chart: {} },
    });
    const result = await run(
      'sheets_add_chart',
      {
        document_id: 'd1',
        type: 'bar',
        data_range: 'A1:C6',
        title: 'Spend by month',
        x_axis_column: 'a',
        series_columns: ['B', 'c'],
      },
      v1,
    );
    expect(result.isError).toBeUndefined();
    expectAppendOnly(calls, `${T1}/charts`);
    const chart = (
      calls.find((c) => c.method === 'POST')?.arg as {
        chart: Record<string, unknown>;
      }
    ).chart;
    expect(chart).toMatchObject({
      type: 'bar',
      title: 'Spend by month',
      sourceTabId: 'tab-1',
      sourceRange: 'A1:C6',
      xAxisColumn: 'A',
      seriesColumns: ['B', 'C'],
      anchor: 'E1',
      offsetX: 0,
      offsetY: 0,
      width: 420,
      height: 260,
    });
    expect(String(chart.id)).toMatch(/^chart-/);
    expect(result.structuredContent).toMatchObject({ anchor: 'E1' });
  });

  it('passes the variants of a chart on', async () => {
    const { v1, calls } = fakeV1({ ...TABS, [`POST ${T1}/charts`]: {} });
    await run(
      'sheets_add_chart',
      {
        document_id: 'd1',
        type: 'bar',
        data_range: 'A1:C6',
        stacking: 'stacked',
        line_columns: ['c'],
        right_axis_columns: ['c'],
        data_labels: true,
      },
      v1,
    );
    const post = calls.find((c) => c.method === 'POST');
    expect((post?.arg as { chart: unknown }).chart).toMatchObject({
      stacking: 'stacked',
      lineColumns: ['C'],
      rightAxisColumns: ['C'],
      showDataLabels: true,
    });
  });

  it.each([
    [{ type: 'area', line_columns: ['C'] }, 'line_columns'],
    [{ type: 'bar', horizontal: true, line_columns: ['C'] }, 'line_columns'],
    [
      { type: 'bar', series_columns: ['B'], line_columns: ['C'] },
      'not in series_columns',
    ],
    [{ type: 'bar', right_axis_columns: ['C'] }, 'not drawn as a line'],
    [{ type: 'line', stacking: 'stacked' }, 'stacking needs'],
    [{ type: 'bar', donut: true }, 'donut needs'],
    [{ type: 'line', horizontal: true }, 'horizontal needs'],
    [{ type: 'pie', show_gridlines: true }, 'show_gridlines needs'],
    [{ type: 'pie', options: { valueAxis: { min: 0 } } }, 'options.valueAxis'],
    [{ type: 'pie', options: { holeSize: 50 } }, 'options.holeSize needs'],
    [{ type: 'line', options: { gapWidth: 50 } }, 'options.gapWidth needs'],
    [{ type: 'bar', options: { blanks: 'span' } }, 'options.blanks needs'],
    [
      { type: 'bar', options: { seriesStyles: { B: { smooth: true } } } },
      'options.seriesStyles.B.smooth needs',
    ],
    [
      {
        type: 'bar',
        stacking: 'stacked',
        options: { seriesStyles: { B: { trendline: 'linear' } } },
      },
      'options.seriesStyles.B.trendline needs',
    ],
    [
      {
        type: 'bar',
        options: { seriesStyles: { B: { points: { Q1: { explode: 9 } } } } },
      },
      'explode needs',
    ],
    [
      { type: 'bar', line_columns: ['C'], options: { seriesInRows: true } },
      'without seriesInRows',
    ],
  ])('refuses options the chart would ignore: %j', async (options, message) => {
    const { v1, calls } = fakeV1({ ...TABS, [`POST ${T1}/charts`]: {} });
    const result = await run(
      'sheets_add_chart',
      { document_id: 'd1', data_range: 'A1:C6', ...options },
      v1,
    );
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain(message);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('reads data from another tab and anchors at A1 by default', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      [`POST ${T1}/charts`]: {},
    });
    await run(
      'sheets_add_chart',
      {
        document_id: 'd1',
        type: 'line',
        data_range: 'A1:B9',
        data_tab: 'Data',
      },
      v1,
    );
    const post = calls.find((c) => c.method === 'POST');
    expect((post?.arg as { chart: unknown }).chart).toMatchObject({
      sourceTabId: 'tab-2',
      anchor: 'A1',
    });
  });

  it('rejects a series column outside the data range', async () => {
    const { v1, calls } = fakeV1({ ...TABS });
    const result = await run(
      'sheets_add_chart',
      {
        document_id: 'd1',
        type: 'bar',
        data_range: 'A1:B5',
        series_columns: ['D'],
      },
      v1,
    );
    expect(result.isError).toBe(true);
    expect(calls.some((c) => c.method !== 'GET')).toBe(false);
  });

  it('stores options, with points named by their category', async () => {
    const { v1, calls } = fakeV1({ ...TABS, [`POST ${T1}/charts`]: {} });
    const options = {
      headerRow: true,
      valueAxis: { min: 0, numberFormat: 'compact' },
      seriesStyles: { B: { points: { 'v1.5 (한)': { color: '#ff0000' } } } },
    };
    const result = await run(
      'sheets_add_chart',
      {
        document_id: 'd1',
        type: 'bar',
        data_range: 'A1:C6',
        show_gridlines: false,
        color_palette: 'warm',
        options,
      },
      v1,
    );
    const post = calls.find((c) => c.method === 'POST');
    expect((post?.arg as { chart: unknown }).chart).toMatchObject({
      showGridlines: false,
      colorPalette: 'warm',
      headerRow: true,
      valueAxis: { min: 0, numberFormat: 'compact' },
      seriesStyles: {
        B: { points: { [chartPointKey('v1.5 (한)')]: { color: '#ff0000' } } },
      },
    });
    expect(result.structuredContent).toMatchObject({
      data_range: 'A1:C6',
      show_gridlines: false,
      options,
    });
  });

  it('names a wrong option', async () => {
    const { v1 } = fakeV1(TABS);
    const chart = { document_id: 'd1', type: 'bar', data_range: 'A1:C6' };
    const result = await run(
      'sheets_add_chart',
      { ...chart, options: { valueAxis: { minimum: 0 } } },
      v1,
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("'valueAxis.minimum'");
    expect(() =>
      def('sheets_add_chart').inputSchema.parse({
        ...chart,
        options: { valueaxis: {} },
      }),
    ).toThrow(/valueaxis/);
  });
});

describe('charts that exist', () => {
  const CHART: SheetChart = {
    id: 'chart-1',
    type: 'bar',
    title: 'Sales',
    sourceTabId: 'tab-2',
    sourceRange: 'A1:C6',
    xAxisColumn: 'A',
    seriesColumns: ['B', 'C'],
    lineColumns: ['C'],
    anchor: 'E1',
    offsetX: 7,
    offsetY: 3,
    width: 420,
    height: 260,
    showDataLabels: true,
    seriesStyles: { B: { points: { 'c:Q1%2E5': { color: '#ff0000' } } } },
  };
  const ROUTES = {
    ...TABS,
    [`GET ${T1}/charts`]: { charts: [CHART] },
    [`PATCH ${T1}/charts/chart-1`]: {},
  };
  const update = async (args: object, chart: Partial<SheetChart> = {}) => {
    const { v1, calls } = fakeV1({
      ...ROUTES,
      [`GET ${T1}/charts`]: { charts: [{ ...CHART, ...chart }] },
    });
    const result = await run(
      'sheets_update_chart',
      { document_id: 'd1', chart_id: 'chart-1', ...args },
      v1,
    );
    const patch = calls.find((c) => c.method === 'PATCH')?.arg as
      | { chart: unknown }
      | undefined;
    return { result, patch: patch?.chart };
  };

  it('are listed by the names of the arguments', async () => {
    const { v1 } = fakeV1(ROUTES);
    const result = await run('sheets_list_charts', { document_id: 'd1' }, v1);
    expect(result.structuredContent).toEqual({
      tab: { id: 'tab-1', name: 'Budget' },
      charts: [
        {
          id: 'chart-1',
          type: 'bar',
          title: 'Sales',
          data_range: 'A1:C6',
          data_tab: 'tab-2',
          x_axis_column: 'A',
          series_columns: ['B', 'C'],
          line_columns: ['C'],
          anchor: 'E1',
          width: 420,
          height: 260,
          data_labels: true,
          options: {
            seriesStyles: { B: { points: { 'Q1.5': { color: '#ff0000' } } } },
          },
        },
      ],
    });
  });

  it('take back what the list returned', async () => {
    const { v1 } = fakeV1(ROUTES);
    const list = await run('sheets_list_charts', { document_id: 'd1' }, v1);
    const [listed] = (
      list.structuredContent as { charts: Array<Record<string, unknown>> }
    ).charts;
    delete listed.id;
    const { result, patch } = await update(listed);
    expect(result.isError).toBeUndefined();
    const stored: Partial<SheetChart> = { ...CHART };
    delete stored.id;
    // Where it already is.
    delete stored.anchor;
    delete stored.offsetX;
    delete stored.offsetY;
    expect(patch).toEqual(stored);
  });

  it.each(['..', '.'])('are not deleted by the id %s', async (chart_id) => {
    // `fetch` would resolve it to the tab, or to all charts.
    const { v1, calls } = fakeV1(ROUTES);
    const result = await run(
      'sheets_delete_chart',
      { document_id: 'd1', chart_id },
      v1,
    ).catch((error: Error) => ({ isError: true, error }));
    expect(result.isError).toBe(true);
    expect(calls.filter((c) => c.method === 'DELETE')).toEqual([]);
  });

  it('move to another anchor and take another size', async () => {
    const { patch } = await update({
      anchor: 'b3',
      width: 500,
      height: 300,
      data_tab: 'tab-1',
    });
    expect(patch).toEqual({
      anchor: 'B3',
      offsetX: 0,
      offsetY: 0,
      width: 500,
      height: 300,
      sourceTabId: 'tab-1',
    });
  });

  it('change by the arguments given only', async () => {
    const { result, patch } = await update({
      title: null,
      series_columns: ['c'],
      options: {
        valueAxis: { max: null, min: 0 },
        seriesStyles: { B: { points: { 'Q1.5': null } } },
        subtitle: null,
      },
    });
    expect(patch).toEqual({
      title: null,
      seriesColumns: ['C'],
      valueAxis: { max: null, min: 0 },
      seriesStyles: { B: { points: { 'c:Q1%2E5': null } } },
      subtitle: null,
    });
    expect(result.structuredContent).toMatchObject({
      id: 'chart-1',
      series_columns: ['C'],
      options: { valueAxis: { min: 0 } },
    });
    expect(result.structuredContent).not.toHaveProperty('title');
  });

  it('keep what a new type ignores, but refuse to set it', async () => {
    expect((await update({ type: 'pie' })).patch).toEqual({ type: 'pie' });
    const refused = await update({ type: 'pie', stacking: 'stacked' });
    expect(refused.result.isError).toBe(true);
    expect(refused.patch).toBeUndefined();
    // Judged by the chart as it will be, not by the arguments alone.
    expect((await update({ right_axis_columns: ['C'] })).patch).toEqual({
      rightAxisColumns: ['C'],
    });
    expect((await update({ donut: true })).result.isError).toBe(true);
  });

  it.each([
    [{ data_range: 'D1:E9' }, {}, 'pass new x_axis_column, or null'],
    [{ series_columns: ['Z'] }, {}, 'outside the data range A1:C6'],
    [{ series_columns: ['B'] }, { sourceRange: '#REF!' }, 'pass data_range'],
    [{ chart_id: 'nope' }, {}, 'Charts: "chart-1"'],
    [{}, {}, 'Nothing to change'],
  ])('refuse %j of %j', async (args, chart, message) => {
    const { result, patch } = await update(args, chart);
    expect(text(result)).toContain(message);
    expect(result.isError).toBe(true);
    expect(patch).toBeUndefined();
  });

  it('can be repaired after their range is lost', async () => {
    const { patch } = await update(
      { data_range: 'a1:c9', series_columns: ['B'] },
      { sourceRange: '#REF!' },
    );
    expect(patch).toEqual({ sourceRange: 'A1:C9', seriesColumns: ['B'] });
  });

  it('are deleted by id', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      [`DELETE ${T1}/charts/chart%2F1`]: { id: 'chart/1', deleted: true },
    });
    const result = await run(
      'sheets_delete_chart',
      { document_id: 'd1', chart_id: 'chart/1' },
      v1,
    );
    expect(result.isError).toBeUndefined();
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
  });
});

describe('sheets_add_conditional_format', () => {
  it('appends a rule over the range', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      [`POST ${T1}/conditional-formats`]: { rule: {} },
    });
    const result = await run(
      'sheets_add_conditional_format',
      {
        document_id: 'd1',
        range: 'D2:D20',
        condition: 'greaterThan',
        value: '1000',
        style: { text_color: '#c00000', bold: true },
      },
      v1,
    );
    expect(result.isError).toBeUndefined();
    expectAppendOnly(calls, `${T1}/conditional-formats`);
    const rule = (
      calls.find((c) => c.method === 'POST')?.arg as {
        rule: Record<string, unknown>;
      }
    ).rule;
    expect(rule).toMatchObject({
      ranges: [
        [
          { r: 2, c: 4 },
          { r: 20, c: 4 },
        ],
      ],
      op: 'greaterThan',
      value: '1000',
      style: { tc: '#c00000', b: true },
    });
    expect(String(rule.id)).toMatch(/^cf-/);
  });

  it('requires both bounds for between', async () => {
    const { v1, calls } = fakeV1({ ...TABS });
    const result = await run(
      'sheets_add_conditional_format',
      {
        document_id: 'd1',
        range: 'A1:A3',
        condition: 'between',
        value: '1',
        style: { fill_color: '#eeeeee' },
      },
      v1,
    );
    expect(result.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('requires a style', async () => {
    const { v1 } = fakeV1({ ...TABS });
    const result = await run(
      'sheets_add_conditional_format',
      { document_id: 'd1', range: 'A1:A3', condition: 'isEmpty', style: {} },
      v1,
    );
    expect(result.isError).toBe(true);
  });
});

describe('sheets_insert_image', () => {
  it('places an https image through the POST route', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      [`POST ${T1}/images`]: { image: {} },
    });
    const result = await run(
      'sheets_insert_image',
      {
        document_id: 'd1',
        url: 'https://example.com/logo.png',
        anchor: 'f1',
        width: 120,
        height: 40,
        alt: 'Logo',
      },
      v1,
    );
    expect(result.isError).toBeUndefined();
    expectAppendOnly(calls, `${T1}/images`);
    const image = (
      calls.find((c) => c.method === 'POST')?.arg as {
        image: Record<string, unknown>;
      }
    ).image;
    expect(image).toMatchObject({
      src: 'https://example.com/logo.png',
      anchor: 'F1',
      offsetX: 0,
      offsetY: 0,
      width: 120,
      height: 40,
      originalWidth: 120,
      originalHeight: 40,
      alt: 'Logo',
    });
    expect(String(image.id)).toMatch(/^image-/);
  });

  it('accepts an image uploaded to this workspace', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      [`POST ${T1}/images`]: {},
    });
    const result = await run(
      'sheets_insert_image',
      {
        document_id: 'd1',
        url: '/api/v1/workspaces/ws-1/images/abc-123.png',
        anchor: 'A1',
        width: 100,
        height: 100,
      },
      v1,
    );
    expect(result.isError).toBeUndefined();
    expectAppendOnly(calls, `${T1}/images`);
  });

  describe('the stored src of a workspace image', () => {
    const KEYS = [
      'PUBLIC_API_URL',
      'WAFFLEBASE_API_ORIGIN',
      'GITHUB_CALLBACK_URL',
    ];
    let saved: Record<string, string | undefined>;
    beforeEach(() => {
      saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
      for (const k of KEYS) delete process.env[k];
    });
    afterEach(() => {
      for (const k of KEYS) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    });

    async function storedSrc(url: string): Promise<unknown> {
      const { v1, calls } = fakeV1({ ...TABS, [`POST ${T1}/images`]: {} });
      await run(
        'sheets_insert_image',
        { document_id: 'd1', url, anchor: 'A1', width: 10, height: 10 },
        v1,
      );
      const post = calls.find((c) => c.method === 'POST');
      return (post?.arg as { image: { src: unknown } }).image.src;
    }

    it('is absolute on the public API origin, as the editor stores it', async () => {
      process.env.PUBLIC_API_URL = 'https://api.example.com/';
      expect(await storedSrc('/api/v1/workspaces/ws-1/images/abc.png')).toBe(
        'https://api.example.com/api/v1/workspaces/ws-1/images/abc.png',
      );
    });

    it('stays relative when no public API origin is configured', async () => {
      expect(await storedSrc('/api/v1/workspaces/ws-1/images/abc.png')).toBe(
        '/api/v1/workspaces/ws-1/images/abc.png',
      );
    });

    it('leaves an https URL as given', async () => {
      process.env.PUBLIC_API_URL = 'https://api.example.com';
      expect(await storedSrc('https://cdn.example.com/logo.png')).toBe(
        'https://cdn.example.com/logo.png',
      );
    });
  });

  it.each([
    'http://example.com/a.png',
    'javascript:alert(1)',
    '/api/v1/workspaces/other-ws/images/abc',
    'data:image/png;base64,AAAA',
  ])('rejects %s', async (url) => {
    const { v1, calls } = fakeV1({ ...TABS });
    const result = await run(
      'sheets_insert_image',
      { document_id: 'd1', url, anchor: 'A1', width: 10, height: 10 },
      v1,
    );
    expect(result.isError).toBe(true);
    expect(calls.some((c) => c.method !== 'GET')).toBe(false);
  });
});
