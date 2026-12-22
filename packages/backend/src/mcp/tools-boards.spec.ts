import { annotationsFor, runTool, TOOLS, type ToolDef } from './tools';
import { BOARD_TOOLS, formatBoardElements } from './tools-boards';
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
  } as unknown as V1Client;
  return { v1, calls };
}

function text(result: {
  content: Array<{ type: string; text?: string }>;
}): string {
  return result.content.map((c) => c.text ?? '').join('\n');
}

const BOARD = 'documents/b1/board';

describe('board tools', () => {
  it('are registered in the catalog, with destructive hints on fix-up tools', () => {
    for (const t of BOARD_TOOLS) expect(def(t.name)).toBe(t);
    expect(def('board_list_elements').class).toBe('read');
    for (const name of ['board_update_elements', 'board_delete_elements']) {
      expect(annotationsFor(def(name))).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
      });
    }
    expect(annotationsFor(def('board_add_shapes')).destructiveHint).toBe(false);
  });

  it('board_list_elements prints one compact line per element', async () => {
    const elements = [
      {
        id: 's1',
        kind: 'section',
        title: 'Now',
        frame: { x: 0, y: 0, w: 600, h: 400.4, rotation: 0 },
        color: '#DCFCE7',
        locked: true,
      },
      {
        id: 'a',
        kind: 'sticky',
        text: 'Ship\nfaster',
        color: '#FFF8B8',
        section: 's1',
        frame: { x: 40, y: 40, w: 180, h: 180, rotation: 0 },
      },
      {
        id: 'c',
        kind: 'connector',
        from: 'a',
        frame: { x: 0, y: 0, w: 1, h: 1, rotation: 0 },
      },
    ];
    const { v1, calls } = fakeV1({ [`GET ${BOARD}/elements`]: { elements } });
    const res = await runTool(
      def('board_list_elements'),
      { document_id: 'b1' },
      { v1 },
    );
    expect(calls).toEqual([{ method: 'GET', path: `${BOARD}/elements` }]);
    expect(res.structuredContent).toEqual({ elements });
    const lines = text(res).split('\n');
    expect(lines[1]).toBe('s1  section  0,0 600x400  "Now"  #DCFCE7  locked');
    expect(lines[2]).toBe(
      'a  sticky  40,40 180x180  "Ship / faster"  #FFF8B8  in s1',
    );
    expect(lines[3]).toBe('c  connector  a -> (free)');
    expect(formatBoardElements([])).toBe('The board is empty.');
  });

  it('board_add_sections posts one section per entry, mapping frame and wrap', async () => {
    const { v1, calls } = fakeV1({
      [`POST ${BOARD}/sections`]: {
        id: 'x',
        frame: {},
        members: [],
        moved: [],
      },
    });
    const res = await runTool(
      def('board_add_sections'),
      {
        document_id: 'b1',
        sections: [
          { title: 'Now', x: 0, y: 0, width: 600, height: 900, color: 'green' },
          {
            title: 'Ideas',
            element_ids: ['a', 'b'],
            layout: 'grid',
            x: 5,
            y: 6,
          },
        ],
      },
      { v1 },
    );
    expect(res.isError).toBeUndefined();
    expect(calls.map((c) => c.arg)).toEqual([
      { title: 'Now', frame: { x: 0, y: 0, w: 600, h: 900 }, color: 'green' },
      {
        title: 'Ideas',
        elementIds: ['a', 'b'],
        at: { x: 5, y: 6 },
        layout: 'grid',
      },
    ]);
    expect(
      (res.structuredContent as { sections: unknown[] }).sections,
    ).toHaveLength(2);
  });

  it('board_add_text maps snake_case onto the text route', async () => {
    const { v1, calls } = fakeV1({ [`POST ${BOARD}/text`]: { id: 't1' } });
    await runTool(
      def('board_add_text'),
      {
        document_id: 'b1',
        texts: [
          {
            text: 'Roadmap',
            x: 0,
            y: -120,
            font_size: 48,
            bold: true,
            color: '#A93F48',
          },
          { text: 'note', near: 's1', side: 'below', width: 300 },
        ],
      },
      { v1 },
    );
    expect(calls.map((c) => c.arg)).toEqual([
      {
        text: 'Roadmap',
        x: 0,
        y: -120,
        fontSize: 48,
        bold: true,
        color: '#A93F48',
      },
      { text: 'note', w: 300, near: 's1', side: 'below' },
    ]);
  });

  it('board_add_shapes sends one batch with camelCase fields', async () => {
    const { v1, calls } = fakeV1({
      [`POST ${BOARD}/shapes`]: { ids: ['x', 'y'] },
    });
    const res = await runTool(
      def('board_add_shapes'),
      {
        document_id: 'b1',
        shapes: [
          {
            kind: 'diamond',
            text: 'Ok?',
            x: 1,
            y: 2,
            width: 200,
            height: 100,
            color: 'yellow',
          },
          {
            text: 'Step',
            text_color: '#111111',
            border_color: '#222222',
            font_size: 24,
            bold: true,
          },
        ],
        near: 'a',
        columns: 2,
      },
      { v1 },
    );
    expect(res.structuredContent).toEqual({ ids: ['x', 'y'] });
    expect(calls[0].arg).toEqual({
      shapes: [
        {
          kind: 'diamond',
          text: 'Ok?',
          x: 1,
          y: 2,
          w: 200,
          h: 100,
          color: 'yellow',
        },
        {
          kind: 'rect',
          text: 'Step',
          textColor: '#111111',
          borderColor: '#222222',
          fontSize: 24,
          bold: true,
        },
      ],
      near: 'a',
      columns: 2,
    });
  });

  it('board_add_connectors sends ends, label and style', async () => {
    const { v1, calls } = fakeV1({
      [`POST ${BOARD}/connectors`]: { ids: ['k'] },
    });
    await runTool(
      def('board_add_connectors'),
      {
        document_id: 'b1',
        connectors: [
          {
            from: 'a',
            to: 'b',
            label: 'yes',
            arrows: 'both',
            routing: 'elbow',
            dashed: true,
            color: '#000000',
          },
          { from: 'b', to: 'c' },
        ],
      },
      { v1 },
    );
    expect(calls[0].arg).toEqual({
      connectors: [
        {
          from: 'a',
          to: 'b',
          label: 'yes',
          arrows: 'both',
          routing: 'elbow',
          color: '#000000',
          dashed: true,
        },
        { from: 'b', to: 'c' },
      ],
    });
  });

  it('board_update_elements patches moves and content in one batch', async () => {
    const { v1, calls } = fakeV1({
      [`PATCH ${BOARD}/elements`]: {
        moved: ['a'],
        carried: [],
        updated: ['a', 'c'],
      },
    });
    const res = await runTool(
      def('board_update_elements'),
      {
        document_id: 'b1',
        updates: [
          { id: 'a', x: 10, y: 20, width: 300, text: 'Launch', color: 'green' },
          { id: 'c', text: '' },
        ],
      },
      { v1 },
    );
    expect(res.isError).toBeUndefined();
    expect(calls[0].arg).toEqual([
      { id: 'a', x: 10, y: 20, w: 300, text: 'Launch', color: 'green' },
      { id: 'c', text: '' },
    ]);

    const half = await runTool(
      def('board_update_elements'),
      { document_id: 'b1', updates: [{ id: 'a', x: 10 }] },
      { v1 },
    );
    expect(half.isError).toBe(true);
    expect(text(half)).toContain('give both x and y');
    expect(calls).toHaveLength(1);
  });

  it('board_delete_elements sends ids as a query and reports a 409', async () => {
    const { v1, calls } = fakeV1({
      [`DELETE ${BOARD}/elements`]: { deleted: ['a', 'b'], detached: [] },
    });
    const res = await runTool(
      def('board_delete_elements'),
      { document_id: 'b1', ids: ['a', 'b'] },
      { v1 },
    );
    expect(res.structuredContent).toEqual({
      deleted: ['a', 'b'],
      detached: [],
    });
    expect(calls[0]).toEqual({
      method: 'DELETE',
      path: `${BOARD}/elements`,
      arg: { ids: 'a,b' },
    });

    const locked = fakeV1({
      [`DELETE ${BOARD}/elements`]: new V1Error(409, 'Locked sections …'),
    });
    const refused = await runTool(
      def('board_delete_elements'),
      { document_id: 'b1', ids: ['a'] },
      { v1: locked.v1 },
    );
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain('409');
  });
});
