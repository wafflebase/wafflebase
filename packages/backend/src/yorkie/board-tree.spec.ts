import {
  BoardYorkieRoot,
  initialBoardRoot,
  readBoardRoot,
  writeBoardRoot,
} from './board-tree';

const ELEMENT = {
  id: 'e1',
  type: 'shape',
  frame: { x: 0, y: 0, w: 100, h: 50, rotation: 0 },
  data: { kind: 'rect' },
} as never;

describe('readBoardRoot', () => {
  it('reads a board root as plain JSON', () => {
    const root: BoardYorkieRoot = {
      meta: { title: 'Retro', unit: 'cm', recentColors: ['#fff'] },
      elements: [ELEMENT],
    };
    expect(readBoardRoot(root)).toEqual({
      meta: { title: 'Retro', unit: 'cm', recentColors: ['#fff'] },
      elements: [ELEMENT],
    });
  });

  it('decodes a packed ink path back into command arrays', () => {
    const packed = {
      id: 'ink',
      type: 'shape',
      frame: { x: 0, y: 0, w: 10, h: 10, rotation: 0 },
      data: { kind: 'freeform', path: { commands: 'q1:M0,0L10000,10000' } },
    } as never;
    const [el] = readBoardRoot({ elements: [packed] }).elements as unknown as {
      data: { path: { commands: unknown } };
    }[];
    expect(el.data.path.commands).toEqual([
      { c: 'M', x: 0, y: 0 },
      { c: 'L', x: 1, y: 1 },
    ]);
  });

  it('defaults an uninitialised root rather than returning undefined fields', () => {
    expect(readBoardRoot({})).toEqual({
      meta: { title: 'Untitled board' },
      elements: [],
    });
  });

  it('unwraps a Yorkie proxy through its own toJSON', () => {
    // A Yorkie value serialises via a `toJSON()` that returns a JSON *string*,
    // so a spread would double-encode it.
    const proxied = {
      toJSON: () => JSON.stringify([ELEMENT]),
    } as unknown as BoardYorkieRoot['elements'];
    expect(readBoardRoot({ elements: proxied }).elements).toEqual([ELEMENT]);
  });
});

describe('writeBoardRoot', () => {
  it('replaces meta and elements', () => {
    const root: BoardYorkieRoot = initialBoardRoot();
    writeBoardRoot(root, {
      meta: { title: 'Roadmap' },
      elements: [ELEMENT],
    });
    expect(root.meta).toEqual({ title: 'Roadmap' });
    expect(root.elements).toEqual([ELEMENT]);
  });

  it('does not leave a stale optional meta field behind', () => {
    const root: BoardYorkieRoot = {
      meta: { title: 'Roadmap', unit: 'cm' },
      elements: [],
    };
    writeBoardRoot(root, { meta: { title: 'Roadmap' }, elements: [] });
    expect(root.meta).toEqual({ title: 'Roadmap' });
  });

  const FONT = {
    family: 'Brand',
    src: '/fonts/00000000-0000-4000-8000-000000000001.ttf',
  };
  const FOREIGN = { family: 'Evil', src: 'https://attacker.example/x.ttf' };

  it('round-trips embedded fonts, less any that are not ours', () => {
    const root: BoardYorkieRoot = {};
    writeBoardRoot(root, {
      meta: { title: 'B', fonts: [FOREIGN, FONT] },
      elements: [],
    });
    expect(root.meta?.fonts).toEqual([FONT]);
    root.meta!.fonts = [FONT, FOREIGN];
    expect(readBoardRoot(root).meta.fonts).toEqual([FONT]);
  });

  it('keeps the embedded fonts when the content has none', () => {
    const root: BoardYorkieRoot = {
      meta: { title: 'B', fonts: [FONT] },
      elements: [],
    };
    writeBoardRoot(root, { meta: { title: 'B2' }, elements: [] });
    expect(root.meta?.fonts).toEqual([FONT]);
  });

  it('keeps meta fields the content JSON does not carry, like anonymous mode', () => {
    const root: BoardYorkieRoot = {
      meta: { title: 'Retro', unit: 'cm', anonymous: true } as never,
      elements: [],
    };
    writeBoardRoot(root, { meta: { title: 'Retro 2' }, elements: [] });
    // `unit` is the writer's own field and goes; `anonymous` is not and stays,
    // or a content PUT would re-reveal every sticky's author.
    expect(root.meta).toEqual({ title: 'Retro 2', anonymous: true });
  });
});

describe('initialBoardRoot', () => {
  it('matches the shape the editor seeds a new board with', () => {
    expect(initialBoardRoot()).toEqual({
      meta: { title: 'Untitled board' },
      elements: [],
    });
  });
});
