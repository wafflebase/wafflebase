// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemDocStore } from '../../src/store/memory.js';
import { footnoteIds, footnoteReference } from '../../src/model/footnotes.js';
import { createBlock, type Block, type Document } from '../../src/model/types.js';
import { WAFFLEDOCS_MIME } from '../../src/view/clipboard.js';
import { Theme } from '../../src/view/theme.js';
import { initialize, type EditorAPI } from '../../src/view/editor.js';

const WORD = 6;
/** On the last line above the bottom margin of the first page. */
const NOTE_Y = Theme.pageGap + 1056 - 96 - 5;

function installCanvasShim(): void {
  const ctx = new Proxy({}, {
    get: (_t, prop) => {
      if (prop === 'measureText') return (text: string) => ({ width: text.length * WORD, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
      if (prop === 'font') return '12px sans-serif';
      return prop === 'canvas' ? null : () => {};
    },
    set: () => true,
  });
  (HTMLCanvasElement.prototype as unknown as { getContext: unknown }).getContext = (kind: string) => (kind === '2d' ? ctx : null);
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  // Wider than a page, so that a client px is a document px.
  HTMLElement.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, toJSON: () => ({}) }) as DOMRect;
}

const para = (id: string, text: string, notes: string[] = []): Block =>
  ({ ...createBlock('paragraph'), id, inlines: [{ text, style: {} }, ...notes.map(footnoteReference)] });

describe('editing footnotes', () => {
  let container: HTMLElement;
  let store: MemDocStore;
  let editor: EditorAPI;
  const frame = window.requestAnimationFrame;

  const open = (doc: Document) => {
    store = new MemDocStore();
    store.setDocument(doc);
    container = document.createElement('div');
    document.body.appendChild(container);
    editor = initialize(container, store);
  };
  const doc = () => store.getDocument();
  const text = (blocks: Block[]) => blocks.map((b) => b.inlines.map((i) => i.text).join('')).join('|');
  const notes = () => (doc().footnotes?.notes ?? []).map(({ blocks }) => text(blocks));
  const textarea = () => container.querySelector('textarea')!;
  const key = (name: string, init: KeyboardEventInit = {}) =>
    textarea().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }));
  const type = (data: string) => {
    textarea().value = data;
    textarea().dispatchEvent(new InputEvent('input', { data, inputType: 'insertText', bubbles: true }));
  };
  const click = (x: number, y: number, times = 1) => {
    for (let i = 0; i < times; i++) {
      container.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: x, clientY: y }));
    }
  };
  const caret = (blockId: string, offset: number) => editor._setSelectionForTest({ anchor: { blockId, offset }, focus: { blockId, offset } });
  /** Where the caret is on the screen at that place of the note being edited. */
  const at = (blockId: string, offset: number) => {
    caret(blockId, offset);
    const { x, y, height } = editor.getCursorScreenRect()!;
    return { x, y: y + height / 2 };
  };
  const clipboard = (kind: string, data: Map<string, string>) => {
    const event = new Event(kind, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: {
      setData: (mime: string, value: string) => data.set(mime, value), getData: (mime: string) => data.get(mime) ?? '', items: [], types: [...data.keys()],
    } });
    textarea().dispatchEvent(event);
  };

  beforeEach(() => {
    installCanvasShim();
    document.body.innerHTML = '';
    window.requestAnimationFrame = () => 0;
  });
  afterEach(() => {
    editor.dispose();
    window.requestAnimationFrame = frame;
  });

  it('adds one at the caret and types in it, then goes back behind its number', () => {
    open({ blocks: [para('a', 'one two')] });
    caret('a', 3);
    editor.insertFootnote();
    expect(editor.getEditContext()).toBe('footnote');
    type('note');
    expect([text(doc().blocks), notes()]).toEqual(['one* two', ['note']]);

    key('Escape');
    expect(editor.getEditContext()).toBe('body');
    expect(editor._getCursorForTest()).toMatchObject({ blockId: 'a', offset: 4 });
    type('!');
    expect(text(doc().blocks)).toBe('one*! two');
    expect(doc().blocks[0].inlines.at(-1)!.style.superscript).toBeUndefined();
    expect(doc().blocks[0].inlines.filter((i) => i.style.superscript).map((i) => i.text)).toEqual(['*']);
  });

  it('adds one with the keyboard, and none inside a note', () => {
    open({ blocks: [para('a', 'one')] });
    caret('a', 3);
    key('f', { ctrlKey: true, altKey: true, code: 'KeyF' });
    editor.insertFootnote();
    expect([text(doc().blocks), notes()]).toEqual(['one*', ['']]);
  });

  it('puts a table and a line under a rule in the note, not in the body', () => {
    open({ blocks: [para('a', 'one', ['n']), para('b', 'two')], footnotes: { notes: [{ id: 'n', blocks: [para('p', 'note'), para('q', '---')] }] } });
    click(200, NOTE_Y);
    caret('p', 2);
    editor.insertTable(1, 1);
    expect(text(doc().blocks)).toBe('one*|two');
    expect(doc().footnotes!.notes[0].blocks.map((block) => block.type)).toEqual(['paragraph', 'table', 'paragraph', 'paragraph']);

    caret('q', 3);
    key('Enter');
    type('below');
    expect(text(doc().blocks)).toBe('one*|two');
    expect(doc().footnotes!.notes[0].blocks.slice(-2).map(({ type: kind, inlines }) => [kind, inlines.map((i) => i.text).join('')]))
      .toEqual([['horizontal-rule', ''], ['paragraph', 'below']]);
  });

  it('does not take the number of a footnote for a bullet, or for text to replace', () => {
    open({ blocks: [{ ...para('a', '', ['n']), inlines: [footnoteReference('n')] }, para('b', 'a * b')] });
    caret('a', 1);
    type(' ');
    expect([doc().blocks[0].type, text(doc().blocks), footnoteIds(doc().blocks)]).toEqual(['paragraph', '* |a * b', ['n']]);
    expect(editor.getDoc().searchText('*').map(({ blockId }) => blockId)).toEqual(['b']);
  });

  it('does not leave the caret in a note that went from the page', () => {
    open({ blocks: [para('a', 'one')], footnotes: { notes: [{ id: 'n', blocks: [para('p', 'note')] }] } });
    caret('p', 2);
    editor.validateCursorPosition();
    expect(editor._getCursorForTest().blockId).toBe('a');
  });

  it('takes both back with one undo', () => {
    open({ blocks: [para('a', 'one')] });
    caret('a', 3);
    editor.insertFootnote();
    editor.undo();
    expect([text(doc().blocks), notes(), editor.getEditContext()]).toEqual(['one', [], 'body']);
  });

  it('is entered with a click on it, and left with one on the text', () => {
    open({ blocks: [para('a', 'one', ['x'])], footnotes: { notes: [{ id: 'x', blocks: [para('n', 'some note')] }] } });
    click(200, NOTE_Y);
    expect(editor.getEditContext()).toBe('footnote');
    const { x, y } = at('n', 4);
    expect(y + container.scrollTop).toBeGreaterThan(900);
    click(x + 1, y);
    expect(editor._getCursorForTest()).toMatchObject({ blockId: 'n', offset: 4 });
    click(200, 200);
    expect(editor.getEditContext()).toBe('body');
  });

  it('is entered from its number with two clicks, not from the text beside it', () => {
    open({ blocks: [para('a', 'one', ['x'])], footnotes: { notes: [{ id: 'x', blocks: [para('n', 'some note')] }] } });
    const { x, y } = at('a', 3);
    click(x - 1, y, 2);
    expect(editor.getEditContext()).toBe('body');
    key('ArrowRight');
    click(400, 400);
    click(x + 2, y, 2);
    expect(editor.getEditContext()).toBe('footnote');
  });

  it('moves between the lines of a note with the arrows', () => {
    open({ blocks: [para('a', 'one', ['x'])], footnotes: { notes: [{ id: 'x', blocks: [para('n', 'first'), para('m', 'second')] }] } });
    click(200, NOTE_Y);
    caret('n', 2);
    key('ArrowDown');
    expect(editor._getCursorForTest().blockId).toBe('m');
    key('ArrowDown');
    expect(editor._getCursorForTest().blockId).toBe('m');
    key('ArrowUp');
    expect(editor._getCursorForTest().blockId).toBe('n');
  });

  it('makes a note for a reference that has none only when it is edited', () => {
    open({ blocks: [para('a', 'one', ['x'])] });
    expect(doc().footnotes).toBeUndefined();
    click(200, NOTE_Y);
    type('late');
    expect(doc().footnotes?.notes).toMatchObject([{ id: 'x', blocks: [{ inlines: [{ text: 'late' }] }] }]);
  });

  it('deletes the reference with the backspace behind it', () => {
    open({ blocks: [para('a', 'one', ['x'])] });
    caret('a', 4);
    key('Backspace');
    expect(footnoteIds(doc().blocks)).toEqual([]);
    expect(text(doc().blocks)).toBe('one');
  });

  it('leaves a note whose reference a peer deleted', () => {
    open({ blocks: [para('a', 'one', ['x']), para('b', 'two')], footnotes: { notes: [{ id: 'x', blocks: [para('n', 'note')] }] } });
    click(200, NOTE_Y);
    store.deleteText('a', 3, 1);
    editor.getDoc().refresh();
    editor.validateCursorPosition();
    expect(editor.getEditContext()).toBe('body');
    expect(editor._getCursorForTest().blockId).toBe('a');
  });

  it('pastes a reference with a copy of its note, and without it into a note', () => {
    open({ blocks: [para('a', 'one', ['x'])], footnotes: { notes: [{ id: 'x', blocks: [para('n', 'note')] }] } });
    const data = new Map<string, string>();
    editor._setSelectionForTest({ anchor: { blockId: 'a', offset: 0 }, focus: { blockId: 'a', offset: 4 } });
    clipboard('copy', data);
    expect(data.has(WAFFLEDOCS_MIME)).toBe(true);
    caret('a', 4);
    clipboard('paste', data);
    expect([text(doc().blocks), notes()]).toEqual(['one*one*', ['note', 'note']]);
    const ids = footnoteIds(doc().blocks);
    expect(ids).toHaveLength(2);
    expect(doc().footnotes!.notes.map(({ id }) => id)).toEqual(ids);
    expect(new Set(doc().footnotes!.notes.map(({ blocks }) => blocks[0].id)).size).toBe(2);

    click(200, NOTE_Y);
    caret('n', 4);
    clipboard('paste', data);
    expect(notes()).toEqual(['noteone', 'note']);
    expect(footnoteIds(doc().footnotes!.notes.flatMap(({ blocks }) => blocks))).toEqual([]);
  });
});
