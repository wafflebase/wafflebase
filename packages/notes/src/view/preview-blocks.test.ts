import hljs from 'highlight.js/lib/common';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetMermaidStateForTests, type MermaidLike } from './mermaid.js';
import { PreviewBlocks } from './preview-blocks.js';
import { PreviewCursors } from './preview-cursors.js';
import { NotePreview } from './preview.js';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const lineOf = (el: Element | null | undefined) => [
  el?.getAttribute('data-source-line'),
  el?.getAttribute('data-source-line-end'),
];

describe('PreviewBlocks', () => {
  const mount = () => {
    const root = document.createElement('div');
    const onInsert = vi.fn();
    return { root, onInsert, blocks: new PreviewBlocks(root, onInsert) };
  };

  it('hands only newly built nodes to onInsert', () => {
    const { blocks, onInsert } = mount();
    const seen: string[] = [];
    onInsert.mockImplementation((f: DocumentFragment) =>
      seen.push(f.textContent ?? ''),
    );
    blocks.patch(['<p>a</p>', '<p>b</p>', '<p>c</p>']);
    blocks.patch(['<p>a</p>', '<p>B</p>', '<p>c</p>']);
    expect(seen).toEqual(['abc', 'B']);
  });

  it('keeps nodes it did not create, and builds before them', () => {
    const { root, blocks } = mount();
    const foreign = document.createElement('aside');
    root.append(foreign);
    blocks.patch(['<p>a</p>']);
    blocks.patch(['<p>a</p>', '<p>b</p>']);
    blocks.patch([]);
    expect(root.innerHTML).toBe('<aside></aside>');
    blocks.patch(['<p>c</p>']);
    expect(root.innerHTML).toBe('<p>c</p><aside></aside>');
    expect(root.lastChild).toBe(foreign);
  });

  it('falls back to a whole parse when a block swallows the next one', () => {
    const { root, blocks } = mount();
    const full = (htmls: string[]) => {
      const el = document.createElement('div');
      el.innerHTML = htmls.join('');
      return el.innerHTML;
    };
    // The unbalanced block arrives alone in the changed run, where there is no
    // following block in the same parse to expose it.
    for (const htmls of [
      ['<p>a</p>', '<p>b</p>', '<p>c</p>'],
      ['<p>a</p>', '<div>b', '<p>c</p>'],
      ['<p>a</p>', '<div>b', '<p>C</p>'],
      ['<p>a</p>', '<p>b</p>', '<p>C</p>'],
    ]) {
      blocks.patch(htmls);
      expect(root.innerHTML).toBe(full(htmls));
    }
  });

  it('rebuilds invalidated blocks even when their HTML is unchanged', () => {
    const { root, blocks } = mount();
    blocks.patch(['<p>a</p>', '<p class="x">b</p>', '<p>c</p>']);
    const [a, b, c] = root.children;
    blocks.invalidate('class="x"');
    blocks.patch(['<p>a</p>', '<p class="x">b</p>', '<p>c</p>']);
    expect(root.children[0]).toBe(a);
    expect(root.children[1]).not.toBe(b);
    expect(root.children[2]).toBe(c);
  });
});

describe('NotePreview block patching', () => {
  /** Asserts the patched DOM is exactly what a first render would build. */
  const expectFresh = (preview: NotePreview, markdown: string) => {
    const fresh = new NotePreview();
    fresh.render(markdown);
    expect(preview.el.innerHTML, markdown).toBe(fresh.el.innerHTML);
    expect(preview.el.isEqualNode(fresh.el)).toBe(true);
  };

  const BASE = [
    '# Title',
    '',
    'See [the docs][ref] and **bold**.',
    '',
    '- one',
    '- two',
    '  - nested',
    '',
    '- loose',
    '',
    '- [ ] todo',
    '- [x] done',
    '  - [ ] child',
    '',
    '| a | b |',
    '| - | - |',
    '| 1 | 2 |',
    '',
    '```js',
    'const x = "data-source-line=\\"3\\"";',
    '```',
    '',
    '<details>',
    '<summary>More</summary>',
    '',
    '- [ ] folded',
    '',
    '</details>',
    '',
    '> quote',
    '> - [ ] quoted',
    '',
    '$$',
    'x^2',
    '$$',
    '',
    '```mermaid',
    'flowchart LR',
    '```',
    '',
    'last',
    '',
    '[ref]: https://example.com/a',
  ];

  it('matches a fresh render through a sequence of edits', () => {
    const lines = [...BASE];
    const at = (text: string) => lines.indexOf(text);
    const edits: Array<() => void> = [
      () => {},
      () => lines.unshift('intro', ''),
      () => lines.splice(0, 2),
      () => lines.splice(at('- loose'), 0, ''),
      () => lines.splice(at('- [ ] todo'), 0, '', ''),
      () => (lines[at('- [x] done')] = '- [ ] done'),
      () => (lines[lines.length - 1] = '[ref]: https://example.com/b'),
      () => lines.pop(),
      () => lines.push('[ref]: https://example.com/c'),
      () => lines.splice(at('| 1 | 2 |'), 0, '| 3 | 4 |'),
      () => lines.splice(at('```js') + 1, 0, '// more'),
      () => lines.splice(at('```js') + 3, 1), // unclosed fence
      () => lines.splice(at('```js') + 3, 0, '```'),
      () => lines.splice(at('</details>'), 1), // unclosed foldout
      () => (lines[at('last')] = 'inside'),
      () => lines.splice(at('> quote') - 1, 0, '</details>'),
      () => lines.splice(at('<details>'), 1), // stray close
      () => lines.splice(at('- one') + 1, 0, '  <details>'), // open in an item
      () => lines.push('', 'tail'),
      () => lines.splice(0, 1),
      () => lines.splice(0, lines.length),
      () => lines.push('back'),
      () => lines.splice(0, 1, ...BASE),
    ];
    const preview = new NotePreview();
    for (const edit of edits) {
      edit();
      const markdown = lines.join('\n');
      preview.render(markdown);
      expectFresh(preview, markdown);
    }
  });

  it('matches a fresh render through random line edits', () => {
    // A fixed-seed generator, so a failure reproduces.
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const lines = [...BASE];
    const preview = new NotePreview();
    for (let i = 0; i < 60; i++) {
      const pos = random(lines.length + 1);
      if (random(2) === 0) lines.splice(pos, 1 + random(3));
      else lines.splice(pos, 0, BASE[random(BASE.length)]);
      const markdown = lines.join('\n');
      preview.render(markdown);
      expectFresh(preview, markdown);
    }
  });

  it('keeps the nodes of blocks an edit did not touch', () => {
    const preview = new NotePreview();
    preview.render('# a\n\nb\n\nc\n\nd');
    const [a, b, c, d] = preview.el.children;
    preview.render('# a\n\nb!\n\nc\n\nd');
    expect(preview.el.children[0]).toBe(a);
    expect(preview.el.children[1]).not.toBe(b);
    expect(preview.el.children[2]).toBe(c);
    expect(preview.el.children[3]).toBe(d);
  });

  it('rebuilds a link whose reference definition changed elsewhere', () => {
    const preview = new NotePreview();
    preview.render('[x][r]\n\nmiddle\n\n[r]: https://a.example');
    preview.render('[x][r]\n\nmiddle\n\n[r]: https://b.example');
    expect(preview.el.querySelector('a')?.getAttribute('href')).toBe(
      'https://b.example',
    );
  });

  it('moves the line attributes of kept blocks and their task items', () => {
    const toggled: number[] = [];
    const preview = new NotePreview({
      onToggleTask: (line) => toggled.push(line),
    });
    preview.render('top\n\n- [ ] a\n- [ ] b\n\nend');
    const list = preview.el.querySelector('ul')!;
    preview.render('top\n\n\n- [ ] a\n- [ ] b\n\nend');

    expect(preview.el.querySelector('ul')).toBe(list);
    expect(lineOf(list)[0]).toBe('3');
    const items = list.querySelectorAll('li');
    expect(lineOf(items[0])[0]).toBe('3');
    expect(lineOf(items[1])[0]).toBe('4');
    expect(lineOf(preview.el.lastElementChild)).toEqual(['6', '6']);

    items[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(toggled).toEqual([4]);
  });

  it('moves lines that shift by different amounts inside one block', () => {
    const preview = new NotePreview();
    preview.render('- [ ] a\n\n- [ ] b\n\n- [ ] c');
    const items = [...preview.el.querySelectorAll('li')];
    preview.render('- [ ] a\n\n\n- [ ] b\n\n- [ ] c');
    expect([...preview.el.querySelectorAll('li')]).toEqual(items);
    expect(items.map((li) => lineOf(li)[0])).toEqual(['0', '3', '5']);
  });

  it('leaves a foldout the reader opened open while editing elsewhere', () => {
    const preview = new NotePreview();
    const doc = '<details>\n<summary>s</summary>\n\nbody\n\n</details>\n\n';
    preview.render(`${doc}a`);
    const details = preview.el.querySelector('details')!;
    details.open = true;
    preview.render(`${doc}ab`);
    preview.render(`intro\n\n${doc}ab`);
    expect(preview.el.querySelector('details')).toBe(details);
    expect(details.open).toBe(true);
  });

  it.each([
    ['at the top level', '<details>\n\nbody'],
    ['twice', '<details>\n\n<details>\n\nbody'],
    ['in a list item', '- item\n\n  <details>\n\n  body'],
    ['in a quote', '> <details>\n>\n> body'],
  ])('keeps other blocks while a foldout is unclosed %s', (_, unclosed) => {
    const note = (text: string) =>
      `<details>\n\nfolded\n\n</details>\n\n${text}\n\n${unclosed}`;
    const preview = new NotePreview();
    preview.render(note('a'));
    const foldout = preview.el.querySelector('details')!;
    foldout.open = true;
    preview.render(note('b'));
    expect(preview.el.querySelector('details')).toBe(foldout);
    expect(foldout.open).toBe(true);
    foldout.open = false;
    expectFresh(preview, note('b'));
  });

  it('highlights a fence again only when it changed or was gone', () => {
    const highlight = vi.spyOn(hljs, 'highlight');
    try {
      const preview = new NotePreview();
      const fence = '```js\nlet a;\n```';
      preview.render(`${fence}\n\na`);
      preview.render(`${fence}\n\nab`);
      expect(highlight).toHaveBeenCalledTimes(1);
      preview.render(`${fence.replace('js', 'ts')}\n\nab`);
      expect(highlight).toHaveBeenCalledTimes(2);
      // One render's worth is kept, so the first fence is no longer cached.
      preview.render(`${fence}\n\nab`);
      expect(highlight).toHaveBeenCalledTimes(3);
    } finally {
      highlight.mockRestore();
    }
  });

  it('settles a kept copy button back on its label after repeated clicks', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', {
      clipboard: { writeText: () => Promise.resolve() },
    });
    try {
      const preview = new NotePreview();
      preview.render('```\ncode\n```');
      const button = preview.el.querySelector<HTMLElement>('.note-copy-btn')!;
      const label = button.textContent;
      button.click();
      await vi.advanceTimersByTimeAsync(100);
      expect(button.textContent).not.toBe(label);
      button.click();
      await vi.advanceTimersByTimeAsync(5000);
      expect(button.textContent).toBe(label);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('survives alongside the cursor overlay', () => {
    const preview = new NotePreview();
    document.body.appendChild(preview.el);
    const cursors = new PreviewCursors(preview.el);
    const peer = {
      clientID: 'p',
      name: 'Peer',
      color: '#ff0000',
      line: 0,
      fromLine: 0,
      toLine: 0,
    };
    const overlay = () =>
      preview.el.querySelector('[data-role="note-preview-cursors"]');

    preview.render('');
    cursors.setPeers([peer]);
    const layer = overlay();
    expect(layer).toBeTruthy();
    for (const doc of ['a', 'a\n\nb', 'x\n\na\n\nb', '', 'a\n\nc']) {
      preview.render(doc);
      expect(overlay()).toBe(layer);
      expect(preview.el.lastChild).toBe(layer);
      // Detached and re-attached, as the overlay does when peers come and go.
      cursors.setPeers([]);
      expectFresh(preview, doc);
      cursors.setPeers([peer]);
    }
    cursors.destroy();
    preview.el.remove();
  });

  describe('mermaid', () => {
    const DIAGRAM = '```mermaid\nflowchart LR\n```';
    const SVG = '<svg><g></g></svg>';

    beforeAll(async () => {
      // Warm the module cache so `flush()`'s one tick is enough; see the same
      // hook in `preview.test.ts`.
      await import('dompurify');
    });
    beforeEach(() => resetMermaidStateForTests());

    const stub = (render: MermaidLike['render']) => ({
      initialize: vi.fn(),
      render: vi.fn(render),
    });

    it('keeps a rendered diagram but rebuilds it for a new theme', async () => {
      const engine = stub(async () => ({ svg: SVG }));
      const preview = new NotePreview({ mermaidLoader: async () => engine });
      preview.render(`${DIAGRAM}\n\na`);
      await flush();
      const svg = preview.el.querySelector('svg');
      expect(svg).toBeTruthy();

      preview.render(`${DIAGRAM}\n\nab`);
      await flush();
      expect(preview.el.querySelector('svg')).toBe(svg);
      expect(engine.render).toHaveBeenCalledTimes(1);

      preview.setTheme('dark');
      preview.render(`${DIAGRAM}\n\nab`);
      await flush();
      expect(engine.render).toHaveBeenCalledTimes(2);
      expect(engine.initialize).toHaveBeenLastCalledWith(
        expect.objectContaining({ theme: 'dark' }),
      );
      expect(preview.el.querySelector('svg')).toBeTruthy();
      expect(preview.el.querySelector('svg')).not.toBe(svg);
    });

    it('finishes a kept placeholder whose pass was superseded', async () => {
      let release = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      const engine = stub(async () => {
        await gate;
        return { svg: SVG };
      });
      const second = '```mermaid\nflowchart TD\n```';
      const preview = new NotePreview({ mermaidLoader: async () => engine });
      preview.render(`${DIAGRAM}\n\n${second}\n\na`);
      await flush();
      expect(engine.render).toHaveBeenCalledTimes(1);

      // The first diagram is mid-layout, the second not started.
      const kept = [...preview.el.querySelectorAll('.note-mermaid')];
      preview.render(`${DIAGRAM}\n\n${second}\n\nab`);
      release();
      await flush();
      await flush();

      expect([...preview.el.querySelectorAll('.note-mermaid')]).toEqual(kept);
      expect(preview.el.querySelectorAll('.note-mermaid svg')).toHaveLength(2);
      expect(engine.render).toHaveBeenCalledTimes(2);
    });

    it('drops an old-theme diagram that lands after the switch', async () => {
      let release = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      let theme = '';
      const engine = {
        initialize: vi.fn((config: Record<string, unknown>) => {
          theme = String(config.theme);
        }),
        render: vi.fn(async () => {
          const svg = `<svg class="${theme}"><g></g></svg>`;
          await gate;
          return { svg };
        }),
      };
      const preview = new NotePreview({ mermaidLoader: async () => engine });
      preview.render(DIAGRAM);
      await flush();
      preview.setTheme('dark');
      preview.render(DIAGRAM);
      release();
      await flush();
      await flush();
      expect(preview.el.querySelector('svg')?.getAttribute('class')).toBe(
        'dark',
      );
    });
  });
});
