import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vitest';
import { EditorView } from '@codemirror/view';
import { MemNoteStore } from '../store/memory.js';
import type { NotePeerSelection, NoteRemoteChange } from '../store/store.js';
import { initialize, type NoteEditorAPI, type NoteViewMode } from './editor.js';
import { NotePreview } from './preview.js';
import {
  PREVIEW_RENDER_DELAY_MS,
  PREVIEW_RENDER_MAX_WAIT_MS,
  PREVIEW_SYNC_MAX_CHARS,
} from './preview-scheduler.js';

/** When the editor renders its preview, and what a not-yet-rendered one does. */
describe('preview rendering', () => {
  // One long paragraph: over the threshold, yet cheap to render.
  const FILLER = 'x'.repeat(PREVIEW_SYNC_MAX_CHARS);
  const large = (head: string) => `${head}\n\n${FILLER}`;

  let render: MockInstance<NotePreview['render']>;
  let mounted: { api: NoteEditorAPI; container: HTMLElement }[] = [];

  beforeEach(() => {
    // Not `requestAnimationFrame`: CodeMirror measures layout in it, which
    // jsdom cannot do.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    render = vi.spyOn(NotePreview.prototype, 'render');
  });
  afterEach(() => {
    for (const { api, container } of mounted) {
      api.dispose();
      container.remove();
    }
    mounted = [];
    render.mockRestore();
    vi.useRealTimers();
  });

  function mount(
    text: string,
    viewMode: NoteViewMode = 'both',
    peers: NotePeerSelection[] = [],
  ) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const store = new MemNoteStore(text);
    let emitRemote!: (change: NoteRemoteChange) => void;
    const subscribe = store.subscribeRemote.bind(store);
    vi.spyOn(store, 'subscribeRemote').mockImplementation((listener) => {
      emitRemote = listener;
      return subscribe(listener);
    });
    let current = peers;
    let emitPresence = () => {};
    vi.spyOn(store, 'getPeerSelections').mockImplementation(() => current);
    vi.spyOn(store, 'subscribePresence').mockImplementation((listener) => {
      emitPresence = listener;
      return () => {};
    });
    const api = initialize(container, store, 'light', false, viewMode);
    mounted.push({ api, container });
    const preview = container.querySelector<HTMLElement>(
      '[data-role="note-preview"]',
    )!;
    const view = EditorView.findFromDOM(container)!;
    return {
      api,
      preview,
      edit: (from: number, to: number, insert: string) =>
        view.dispatch({
          changes: { from, to, insert },
          userEvent: 'input.type',
        }),
      remoteEdit: (from: number, to: number, insert: string) =>
        emitRemote({ type: 'edits', changes: [{ from, to, insert }] }),
      remoteReplace: (content: string) =>
        emitRemote({ type: 'replace', content }),
      setPeers: (next: NotePeerSelection[]) => {
        current = next;
        emitPresence();
      },
      /** Click the text of the `index`th rendered task. */
      clickTask: (index: number) =>
        preview
          .querySelectorAll('li.task-list-item')
          [
            index
          ].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })),
      cursorLines: () =>
        Array.from(
          preview.querySelectorAll<HTMLElement>('.note-preview-cursor-bar'),
        ).map((b) => b.dataset.cursorLine),
    };
  }

  const settle = () => vi.advanceTimersByTime(PREVIEW_RENDER_MAX_WAIT_MS * 2);

  it('renders once at mount, and not at all while hidden', () => {
    mount('# Hi');
    expect(render).toHaveBeenCalledTimes(1);
    render.mockClear();
    mount('# Hi', 'edit');
    expect(render).not.toHaveBeenCalled();
  });

  it.each([
    ['small', '# Title'],
    ['large', large('# Title')],
  ])('leaves a hidden preview alone until shown (%s note)', (_, text) => {
    const m = mount(text, 'edit');
    m.edit(7, 7, ' two');
    m.remoteEdit(11, 11, ' three');
    settle();
    expect(render).not.toHaveBeenCalled();

    m.api.setViewMode('view');
    expect(render).toHaveBeenCalledTimes(1);
    expect(m.preview.querySelector('h1')?.textContent).toBe('Title two three');
  });

  it('renders a small note on every change', () => {
    const m = mount('# Title');
    render.mockClear();
    m.edit(7, 7, 's');
    expect(m.preview.querySelector('h1')?.textContent).toBe('Titles');
    m.remoteEdit(8, 8, '!');
    expect(m.preview.querySelector('h1')?.textContent).toBe('Titles!');
    settle();
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('coalesces the changes of a large note, local and remote', () => {
    const m = mount(large('# Title'));
    render.mockClear();
    m.edit(7, 7, 's');
    vi.advanceTimersByTime(PREVIEW_RENDER_DELAY_MS - 1);
    m.remoteEdit(8, 8, '!');
    vi.advanceTimersByTime(PREVIEW_RENDER_DELAY_MS - 1);
    expect(render).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(render).toHaveBeenCalledTimes(1);
    expect(m.preview.querySelector('h1')?.textContent).toBe('Titles!');
  });

  it('refreshes a large note during continuous typing', () => {
    const m = mount(large('# Title'));
    render.mockClear();
    for (let t = 0; t < PREVIEW_RENDER_MAX_WAIT_MS; t += 50) {
      m.edit(7, 7, 's');
      vi.advanceTimersByTime(50);
    }
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('starts deferring when a note grows past the threshold', () => {
    const m = mount('x'.repeat(PREVIEW_SYNC_MAX_CHARS - 1));
    render.mockClear();
    m.edit(0, 0, 'a'); // exactly at the threshold
    expect(render).toHaveBeenCalledTimes(1);
    m.edit(0, 0, 'b');
    expect(render).toHaveBeenCalledTimes(1);
    settle();
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('drops the pending render when a change makes the note small', () => {
    const m = mount(large('# Title'));
    render.mockClear();
    m.edit(7, 7, 's');
    m.remoteReplace('# Short');
    expect(render).toHaveBeenCalledTimes(1);
    settle();
    expect(render).toHaveBeenCalledTimes(1);
  });

  it.each<[string, (api: NoteEditorAPI) => void, number]>([
    ['a theme change', (api) => api.setTheme('dark'), 1],
    ['a switch to view', (api) => api.setViewMode('view'), 1],
    ['a switch to edit', (api) => api.setViewMode('edit'), 0],
    ['dispose', (api) => api.dispose(), 0],
  ])('replaces the pending render on %s', (_, act, renders) => {
    const m = mount(large('# Title'));
    m.edit(7, 7, 's');
    render.mockClear();
    act(m.api);
    settle();
    expect(render).toHaveBeenCalledTimes(renders);
  });

  describe('ticking a task before the preview caught up', () => {
    // Lines 0..2; each is 9 characters plus its newline.
    const TASKS = '- [ ] one\n- [ ] two\n- [ ] six';
    const head = (api: NoteEditorAPI) =>
      api.getText().split('\n\n' + FILLER)[0];

    function mountEdited(...edits: [number, number, string][]) {
      const m = mount(large(TASKS));
      for (const e of edits) m.edit(...e);
      render.mockClear();
      m.clickTask(1); // "two", rendered from line 1 (offsets 10..19)
      // Whatever became of the click, the preview is current at once, and the
      // delayed render it replaced does not follow.
      expect(render).toHaveBeenLastCalledWith(m.api.getText());
      render.mockClear();
      settle();
      expect(render).not.toHaveBeenCalled();
      return m;
    }

    it.each<[string, [number, number, string][], string]>([
      [
        'a line inserted above',
        [[0, 0, '- [ ] new\n']],
        '- [ ] new\n- [ ] one\n- [x] two\n- [ ] six',
      ],
      [
        'Enter at the start of the task line',
        [[10, 10, '\n']],
        '- [ ] one\n\n- [x] two\n- [ ] six',
      ],
      [
        'a task pasted right before it',
        [[10, 10, '- [ ] new\n']],
        '- [ ] one\n- [ ] new\n- [x] two\n- [ ] six',
      ],
      ['the line above deleted', [[0, 10, '']], '- [x] two\n- [ ] six'],
      [
        'the text extended',
        [[19, 19, ' more']],
        '- [ ] one\n- [x] two more\n- [ ] six',
      ],
      [
        'the text shortened from its end',
        [[18, 19, '']],
        '- [ ] one\n- [x] tw\n- [ ] six',
      ],
      [
        // What indenting, and a peer's tick, do: rewrite the whole prefix.
        'the prefix rewritten',
        [[10, 16, '  - [ ] ']],
        '- [ ] one\n  - [x] two\n- [ ] six',
      ],
      [
        // The task's old start is now the start of the pasted line.
        'a task pasted over its prefix',
        [[10, 16, '- [ ] new\n  - [ ] ']],
        '- [ ] one\n- [ ] new\n  - [x] two\n- [ ] six',
      ],
      [
        // Enter there continues the list, leaving the old box to an empty item.
        'Enter between its box and its text',
        [[16, 16, '\n- [ ] ']],
        '- [ ] one\n- [ ] \n- [x] two\n- [ ] six',
      ],
      [
        'the text split in two',
        [[17, 17, '\n- [ ] ']],
        '- [ ] one\n- [x] t\n- [ ] wo\n- [ ] six',
      ],
      [
        'a change made and taken back',
        [
          [0, 0, 'a\n'],
          [0, 2, ''],
        ],
        '- [ ] one\n- [x] two\n- [ ] six',
      ],
    ])('follows the task after %s', (_, edits, expected) => {
      expect(head(mountEdited(...edits).api)).toBe(expected);
    });

    it.each<[string, [number, number, string][], string]>([
      ['its line was deleted', [[10, 20, '']], '- [ ] one\n- [ ] six'],
      ['the last tasks were deleted', [[9, 29, '']], '- [ ] one'],
      [
        'its line was replaced',
        [[10, 19, '- [ ] new']],
        '- [ ] one\n- [ ] new\n- [ ] six',
      ],
      [
        'its line was joined onto the previous task',
        [[9, 10, '']],
        '- [ ] one- [ ] two\n- [ ] six',
      ],
      [
        'its text was deleted up to the next task',
        [[16, 26, '']],
        '- [ ] one\n- [ ] six',
      ],
      ['it stopped being a task', [[10, 16, '']], '- [ ] one\ntwo\n- [ ] six'],
    ])('ignores the click when %s', (_, edits, expected) => {
      expect(head(mountEdited(...edits).api)).toBe(expected);
    });

    // Only the checkbox is on the task's first line.
    const WRAPPED = '- [ ] one\n- [ ] \n  two';
    it.each<[string, [number, number, string][], string]>([
      ['no pending change', [], '- [ ] one\n- [x] \n  two'],
      [
        'a line inserted above',
        [[0, 0, 'new\n']],
        'new\n- [ ] one\n- [x] \n  two',
      ],
      [
        'Enter right after the checkbox',
        [[16, 16, '\n- [ ] ']],
        '- [ ] one\n- [ ] \n- [x] \n  two',
      ],
      [
        'a line inserted right before it',
        [[10, 10, 'new\n']],
        '- [ ] one\nnew\n- [x] \n  two',
      ],
      ["a peer's tick", [[10, 16, '- [x] ']], '- [ ] one\n- [x] \n  two'],
      ['its text replaced', [[19, 22, 'new']], '- [ ] one\n- [ ] \n  new'],
      [
        'text typed after the checkbox',
        [[16, 16, 'new']],
        '- [ ] one\n- [ ] new\n  two',
      ],
      [
        'the task joined onto the line above',
        [[9, 10, ' ']],
        '- [ ] one - [ ] \n  two',
      ],
    ])(
      'handles a task whose text starts a line below: %s',
      (_, edits, want) => {
        const m = mount(large(WRAPPED));
        for (const e of edits) m.edit(...e);
        m.clickTask(1);
        expect(head(m.api)).toBe(want);
      },
    );

    it('leaves a task alone that became literal text in a fence', () => {
      const m = mountEdited([0, 0, '```\n']);
      expect(head(m.api)).toBe('```\n' + TASKS);
    });

    it('ticks a small note with a single render', () => {
      const m = mount(TASKS);
      render.mockClear();
      m.clickTask(1);
      expect(m.api.getText()).toBe('- [ ] one\n- [x] two\n- [ ] six');
      expect(render).toHaveBeenCalledTimes(1);
    });
  });

  describe('peer cursors before the preview caught up', () => {
    // "First" is line 0, "Second" line 2 (offset 7).
    const DOC = large('First\n\nSecond');
    const peer = (at: number): NotePeerSelection => ({
      clientID: 'c1',
      name: 'Alice',
      color: '#3c8cdd',
      from: at,
      to: at,
    });

    it('marks the rendered block the peer is in', () => {
      const m = mount(DOC, 'both', [peer(0)]);
      m.edit(0, 0, 'New\n\nNewer\n\n'); // 12 characters, four lines
      m.setPeers([peer(12 + 8)]);
      // Still the old render, where "Second" is line 2 — line 6 by now.
      expect(m.cursorLines()).toEqual(['2']);
      expect(m.api.canFollowPeer('c1')).toBe(true);
      settle();
      expect(m.cursorLines()).toEqual(['6']);
    });

    it('maps both ends of a selection, made in either direction', () => {
      const m = mount(DOC, 'both', [peer(0)]);
      m.edit(0, 0, 'New\n\nNewer\n\n');
      const tinted = () =>
        Array.from(
          m.preview.querySelectorAll<HTMLElement>('.note-preview-cursor-tint'),
        ).map((el) => el.dataset.cursorLine);
      m.setPeers([{ ...peer(0), from: 12 + 1, to: 12 + 8 }]);
      expect(tinted()).toEqual(['0', '2']);
      expect(m.cursorLines()).toEqual(['2']);
      m.setPeers([{ ...peer(0), from: 12 + 8, to: 12 + 1 }]);
      expect(tinted()).toEqual(['0', '2']);
      expect(m.cursorLines()).toEqual(['0']);
    });

    it('marks the block a peer typing new text is next to', () => {
      const m = mount(DOC, 'both', [peer(0)]);
      m.remoteEdit(13, 13, '\n\nThird');
      m.setPeers([peer(20)]);
      expect(m.cursorLines()).toEqual(['2']);
      settle();
      expect(m.cursorLines()).toEqual(['4']);
    });

    it('catches up before jumping to a peer', () => {
      const m = mount(DOC, 'both', [peer(0)]);
      m.remoteEdit(13, 13, '\n\nThird');
      m.setPeers([peer(20)]);
      m.preview.scrollTo = vi.fn(); // jsdom has none
      expect(m.api.followPeer('c1')).toBe(true);
      expect(
        m.preview.querySelector('[data-source-line="4"]')?.textContent,
      ).toBe('Third');
      expect(m.cursorLines()).toEqual(['4']);
    });

    it('places peers who moved while the preview was hidden on show', () => {
      const m = mount(DOC, 'edit', [peer(0)]);
      m.edit(0, 0, 'New\n\n');
      m.setPeers([peer(5 + 8)]);
      expect(m.api.canFollowPeer('c1')).toBe(false);
      expect(m.api.followPeer('c1')).toBe(false);
      m.api.setViewMode('both');
      expect(m.cursorLines()).toEqual(['4']);
      expect(m.api.canFollowPeer('c1')).toBe(true);
    });
  });
});
