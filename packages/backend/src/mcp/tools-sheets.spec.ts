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

function text(result: { content: Array<{ text: string }> }): string {
  return result.content.map((c) => c.text).join('\n');
}

const TABS = {
  'GET documents/d1/tabs': [
    { id: 'tab-1', name: 'Budget', type: 'sheet' },
    { id: 'tab-2', name: 'Data', type: 'sheet' },
  ],
};

const T1 = 'documents/d1/tabs/tab-1';

/** Run the input through the tool's zod schema first, as the MCP server does. */
async function run(name: string, args: unknown, v1: V1Client) {
  const tool = def(name);
  return runTool(tool, tool.inputSchema.parse(args), { v1 });
}

describe('sheets_format_range', () => {
  it('appends a range-style patch to the stored layer and writes it back', async () => {
    const existing = {
      range: [
        { r: 10, c: 1 },
        { r: 10, c: 1 },
      ],
      style: { i: true },
    };
    const { v1, calls } = fakeV1({
      ...TABS,
      [`GET ${T1}/range-styles`]: { rangeStyles: [existing] },
      [`PUT ${T1}/range-styles`]: { rangeStyles: [] },
    });
    const result = await run(
      'sheets_format_range',
      {
        document_id: 'd1',
        range: 'a1:d1',
        bold: true,
        fill_color: '#fff2cc',
        align: 'center',
        number_format: 'currency',
        currency: 'USD',
        decimals: 2,
      },
      v1,
    );
    expect(result.isError).toBeUndefined();
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.path).toBe(`${T1}/range-styles`);
    expect(put?.arg).toEqual({
      rangeStyles: [
        existing,
        {
          range: [
            { r: 1, c: 1 },
            { r: 1, c: 4 },
          ],
          style: {
            b: true,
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
      [`GET documents/d1/tabs/tab-2/range-styles`]: { rangeStyles: [] },
      [`PUT documents/d1/tabs/tab-2/range-styles`]: {},
    });
    await run(
      'sheets_format_range',
      { document_id: 'd1', tab_id: 'data', range: 'B2:C4', borders: 'outer' },
      v1,
    );
    const put = calls.find((c) => c.method === 'PUT');
    expect((put?.arg as { rangeStyles: unknown[] }).rangeStyles).toEqual([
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

  it('drops older patches the new one fully shadows', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      [`GET ${T1}/range-styles`]: {
        rangeStyles: [
          {
            range: [
              { r: 1, c: 1 },
              { r: 1, c: 1 },
            ],
            style: { b: false },
          },
        ],
      },
      [`PUT ${T1}/range-styles`]: {},
    });
    await run(
      'sheets_format_range',
      { document_id: 'd1', range: 'A1:B2', bold: true },
      v1,
    );
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.arg).toEqual({
      rangeStyles: [
        {
          range: [
            { r: 1, c: 1 },
            { r: 2, c: 2 },
          ],
          style: { b: true },
        },
      ],
    });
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
      [`PUT ${T1}/freeze`]: { rows: 1, cols: 1 },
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
    expect(byPath[`PUT ${T1}/freeze`]).toEqual({ rows: 1, cols: 1 });
    expect(result.structuredContent).toMatchObject({
      freeze: { rows: 1, cols: 1 },
    });
  });

  it('keeps the other freeze axis when only one is given', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      [`GET ${T1}/freeze`]: { rows: 0, cols: 2 },
      [`PUT ${T1}/freeze`]: { rows: 1, cols: 2 },
    });
    await run(
      'sheets_set_dimensions',
      { document_id: 'd1', freeze_rows: 1 },
      v1,
    );
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.arg).toEqual({ rows: 1, cols: 2 });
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
  it('appends a chart beside its data, keeping existing charts', async () => {
    const old = { id: 'chart-old', type: 'pie' };
    const { v1, calls } = fakeV1({
      ...TABS,
      [`GET ${T1}/charts`]: { charts: [old] },
      [`PUT ${T1}/charts`]: { charts: [] },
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
    const put = calls.find((c) => c.method === 'PUT');
    const charts = (put?.arg as { charts: Array<Record<string, unknown>> })
      .charts;
    expect(charts[0]).toEqual(old);
    expect(charts[1]).toMatchObject({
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
    expect(String(charts[1].id)).toMatch(/^chart-/);
    expect(result.structuredContent).toMatchObject({ anchor: 'E1' });
  });

  it('reads data from another tab and anchors at A1 by default', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      [`GET ${T1}/charts`]: { charts: [] },
      [`PUT ${T1}/charts`]: {},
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
    const put = calls.find((c) => c.method === 'PUT');
    expect((put?.arg as { charts: unknown[] }).charts[0]).toMatchObject({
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
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });
});

describe('sheets_add_conditional_format', () => {
  it('appends a rule over the range', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      [`GET ${T1}/conditional-formats`]: { rules: [{ id: 'cf-old' }] },
      [`PUT ${T1}/conditional-formats`]: { rules: [] },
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
    const rules = (
      calls.find((c) => c.method === 'PUT')?.arg as {
        rules: Array<Record<string, unknown>>;
      }
    ).rules;
    expect(rules[0]).toEqual({ id: 'cf-old' });
    expect(rules[1]).toMatchObject({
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
    expect(String(rules[1].id)).toMatch(/^cf-/);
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
  it('places an https image, keeping existing images', async () => {
    const old = { id: 'image-old', src: 'https://x/y.png' };
    const { v1, calls } = fakeV1({
      ...TABS,
      [`GET ${T1}/images`]: { images: [old] },
      [`PUT ${T1}/images`]: { images: [] },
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
    const images = (
      calls.find((c) => c.method === 'PUT')?.arg as {
        images: Array<Record<string, unknown>>;
      }
    ).images;
    expect(images[0]).toEqual(old);
    expect(images[1]).toMatchObject({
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
    expect(String(images[1].id)).toMatch(/^image-/);
  });

  it('accepts an image uploaded to this workspace', async () => {
    const { v1, calls } = fakeV1({
      ...TABS,
      [`GET ${T1}/images`]: { images: [] },
      [`PUT ${T1}/images`]: {},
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
    expect(calls.some((c) => c.method === 'PUT')).toBe(true);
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
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });
});
