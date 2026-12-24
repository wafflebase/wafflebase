import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Document } from '@yorkie-js/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import type { SlidesEditor } from '@wafflebase/slides';

import { TooltipProvider } from '@/components/ui/tooltip';
import type { YorkieSlidesRoot } from '@/types/slides-document';
import { YorkieSlidesStore, ensureSlidesRoot } from '../yorkie-slides-store';
import { SlidesCommentLayer } from './slides-comment-layer';
import { SlidesCommentsPanel, SlidesCommentsToggle } from './slides-comments-panel';
import { SlidesCommentsProvider } from './slides-comments-provider';
import { SlidesCommentStore, writeImportedComments } from './slides-comment-store';
import { useSlidesCommentsView, type CommentMenuItems } from './use-slides-comments-view';

const ann = { id: 1, username: 'ann' };
const bob = { userId: '2', username: 'bob' };

let doc: Document<YorkieSlidesRoot>;
let store: YorkieSlidesStore;
let comments: SlidesCommentStore;
let slides: string[];
let box: string;
let selection: string[];
let menu: CommentMenuItems;
let editor: SlidesEditor;

beforeEach(() => {
  doc = new Document<YorkieSlidesRoot>(`slides-comments-${Math.random()}`);
  ensureSlidesRoot(doc);
  store = new YorkieSlidesStore(doc);
  comments = new SlidesCommentStore(doc);
  store.batch(() => {
    slides = [store.addSlide('blank'), store.addSlide('blank')];
    box = store.addElement(slides[0], {
      type: 'shape',
      frame: { x: 960, y: 540, w: 96, h: 108, rotation: 0 },
      data: { kind: 'rect' },
    });
  });
  selection = [];
  editor = {
    getEditingElementId: () => null,
    getSelection: () => selection,
    isTextEditing: () => false,
  } as unknown as SlidesEditor;
});
afterEach(cleanup);

/** The provider with a view of the slides, as the layouts mount them. */
function Deck({ children }: { children?: ReactNode }) {
  const [slideId, showSlide] = useState(slides[0]);
  menu = useSlidesCommentsView({ editor, slideId, showSlide });
  return (
    <>
      <SlidesCommentsToggle />
      <output>{slides.indexOf(slideId) + 1}</output>
      <SlidesCommentLayer slideId={slideId} />
      <SlidesCommentsPanel />
      {children}
    </>
  );
}

function App({ user = ann, readOnly = false }: { user?: typeof ann | null; readOnly?: boolean }) {
  const panel = useState(false);
  return (
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <TooltipProvider>
          <SlidesCommentsProvider doc={doc as never} store={store} user={user} readOnly={readOnly} panel={panel}>
            <Deck />
          </SlidesCommentsProvider>
        </TooltipProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );
}

/** A thread on a part of `box`'s text, as an import writes it. */
const writeImported = (text: { start: number; length: number; quote: string }) =>
  doc.update((r) =>
    writeImportedComments(r, [
      {
        id: 't',
        anchor: { kind: 'slides', slideId: slides[0], elementId: box, u: 1, v: 0, text },
        comments: [{ id: 'c', author: bob, body: 'hm', createdAt: 1 }],
        resolved: false,
        createdAt: 1,
      },
    ]),
  );

const pins = () => [...document.querySelectorAll<HTMLElement>('[data-slides-comment-pin]')];
const write = async (text: string) => {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: text } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));
  });
};

describe('slides comments', () => {
  it('comments on the selected element with the shortcut, and pins it to its corner', async () => {
    render(<App />);
    selection = [box];
    fireEvent.keyDown(document.body, { key: 'm', code: 'KeyM', ctrlKey: true, altKey: true });
    fireEvent.keyDown(document.body, { key: 'm', code: 'KeyM', metaKey: true, altKey: true });
    await write('look here');
    const [thread] = comments.listThreadsSync();
    expect(thread).toMatchObject({
      anchor: { slideId: slides[0], elementId: box, u: 1, v: 0 },
      comments: [{ body: 'look here', author: { userId: '1', username: 'ann' } }],
    });
    expect(parseFloat(pins()[0].style.left)).toBeCloseTo(55);
    expect(pins()[0].style.top).toBe('50%');

    act(() => store.batch(() => store.updateElementFrame(slides[0], box, { x: 0 })));
    expect(pins()[0].style.left).toBe('5%');
    act(() => store.batch(() => store.removeElement(slides[0], box)));
    expect(pins()[0].style.left).toBe('5%');
    expect(pins()[0].getAttribute('aria-label')).toMatch(/deleted object/);
  });

  it('comments from the menus and from the panel', async () => {
    render(<App />);
    act(() => menu({ at: { x: 192, y: 108 } })[1].run());
    await write('a point');
    selection = [];
    fireEvent.click(screen.getByRole('button', { name: /show comments/i }));
    // The new thread is the open one.
    expect(screen.getByRole('complementary').textContent).toContain('a point');
    fireEvent.click(screen.getByRole('button', { name: /back/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Add comment' }));
    await write('the slide');
    expect(comments.listThreadsSync().map((t) => t.anchor)).toEqual([
      { kind: 'slides', slideId: slides[0], x: 192, y: 108 },
      { kind: 'slides', slideId: slides[0] },
    ]);
    expect(pins().map((p) => [p.style.left, p.style.top])).toEqual([
      ['10%', '10%'],
      ['0%', '0%'],
    ]);
  });

  it('opens a thread from its pin, and from the list on another slide', async () => {
    await comments.addThread({ kind: 'slides', slideId: slides[0] }, 'one', bob);
    await comments.addThread({ kind: 'slides', slideId: slides[1] }, 'two', bob);
    render(<App />);
    expect(pins()).toHaveLength(1);
    fireEvent.click(pins()[0]);
    expect(screen.getByRole('complementary').textContent).toContain('one');
    fireEvent.click(screen.getByRole('button', { name: /back/i }));
    fireEvent.click(screen.getAllByRole('button', { name: /jump to comment/i })[1]);
    expect(screen.getByRole('status').textContent).toBe('2');
    expect(screen.getByRole('complementary').textContent).toContain('Slide 2');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /resolve thread/i }));
    });
    fireEvent.click(screen.getByRole('button', { name: /back/i }));
    expect(pins()).toHaveLength(0);
  });

  it('keeps the thread of a deleted slide in the list', async () => {
    await comments.addThread({ kind: 'slides', slideId: slides[1] }, 'two', bob);
    render(<App />);
    act(() => store.batch(() => store.removeSlide(slides[1])));
    fireEvent.click(screen.getByRole('button', { name: /show comments/i }));
    expect(screen.getByRole('complementary').textContent).toContain('Deleted slide');
    fireEvent.click(screen.getByRole('button', { name: /jump to comment/i }));
    expect(screen.getByRole('status').textContent).toBe('1');
  });

  it.each([
    ['a viewer', { readOnly: true }],
    ['an anonymous visitor', { user: null }],
  ])('lets %s read, and write nothing', async (_who, props) => {
    await comments.addThread({ kind: 'slides', slideId: slides[0] }, 'one', bob);
    const before = doc.getRoot().toJSON!();
    const update = vi.spyOn(doc, 'update');
    render(<App {...props} />);
    expect(menu({ at: { x: 0, y: 0 } })).toEqual([]);
    fireEvent.keyDown(document.body, { key: 'm', code: 'KeyM', ctrlKey: true, altKey: true });
    fireEvent.click(pins()[0]);
    expect(screen.getByRole('complementary').textContent).toContain('one');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /resolve/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /back/i }));
    expect(screen.queryByRole('button', { name: 'Add comment' })).toBeNull();
    expect(update).not.toHaveBeenCalled();
    expect(doc.getRoot().toJSON!()).toEqual(before);
  });

  it('closes the bottom sheet of a narrow screen, which would cover the composer', () => {
    const width = window.innerWidth;
    window.innerWidth = 393;
    vi.stubGlobal('matchMedia', undefined);
    try {
      render(<App />);
      fireEvent.click(screen.getByRole('button', { name: /show comments/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Add comment' }));
      expect(screen.queryByRole('complementary')).toBeNull();
      expect(screen.getByRole('dialog', { name: 'Add comment' })).toBeTruthy();
    } finally {
      window.innerWidth = width;
      vi.unstubAllGlobals();
    }
  });

  it('names the text a thread is on, until that text changes', async () => {
    const label = () => {
      fireEvent.click(pins()[0]);
      return screen.getByRole('complementary').textContent;
    };
    const write = (text: string) =>
      store.batch(() =>
        store.updateElementData(slides[0], box, {
          text: { blocks: [{ id: 'p', type: 'paragraph', inlines: [{ text, style: {} }], style: {} }] },
        } as never),
      );
    write('Net sales');
    writeImported({ start: 4, length: 5, quote: 'sales' });
    render(<App />);
    expect(label()).toContain('Slide 1 · “sales”');
    act(() => write('Net profit'));
    expect(label()).not.toContain('sales');
  });

  it('marks a comment that came from a file', async () => {
    await comments.addThread({ kind: 'slides', slideId: slides[0] }, 'old', {
      userId: 'import:Jane',
      username: 'Jane',
    });
    render(<App />);
    fireEvent.click(pins()[0]);
    expect(screen.getByRole('complementary').textContent).toContain('(imported)');
    expect(screen.queryByRole('button', { name: /more actions/i })).toBeNull();
  });
});
