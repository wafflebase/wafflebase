// @vitest-environment dom-free
import { describe, expect, it } from 'vitest';
import yorkie from '@yorkie-js/sdk';
import { resolveSlideAnchor } from '@wafflebase/slides';
import { YorkieSlidesStore, ensureSlidesRoot } from '@/app/slides/yorkie-slides-store.ts';
import { SlidesCommentStore, writeImportedComments } from '@/app/slides/comments/slides-comment-store.ts';
import type { YorkieSlidesRoot } from '@/types/slides-document.ts';
import type { SlideAnchor } from '@/types/comments.ts';

const ann = { userId: '1', username: 'ann' };
const bob = { userId: '2', username: 'bob' };

function setup() {
  const doc = new yorkie.Document<YorkieSlidesRoot>(`comments-${Math.random()}`);
  ensureSlidesRoot(doc);
  const store = new YorkieSlidesStore(doc);
  let now = 1_700_000_000_000;
  const comments = new SlidesCommentStore(doc, { now: () => now++ });
  let slideId = '';
  let el = '';
  let other = '';
  const box = (x: number) => ({
    type: 'shape' as const,
    frame: { x, y: 100, w: 200, h: 100, rotation: 0 },
    data: { kind: 'rect' as const },
  });
  store.batch(() => {
    slideId = store.addSlide('blank');
    store.addSlide('blank');
    el = store.addElement(slideId, box(100));
    other = store.addElement(slideId, box(500));
  });
  const on = (elementId: string): SlideAnchor => ({ kind: 'slides', slideId, elementId, u: 1, v: 0, x: 300, y: 100 });
  const resolved = () =>
    comments.listThreadsSync().map((t) => {
      const { point, orphan } = resolveSlideAnchor(t.anchor, store.read().slides);
      return { point, orphan };
    });
  return { doc, store, comments, slideId, el, other, on, resolved };
}

describe('SlidesCommentStore', () => {
  it('adds, replies, edits, resolves and deletes', async () => {
    const { comments, slideId, on, el } = setup();
    const t = await comments.addThread(on(el), 'hello', ann);
    await comments.addThread({ kind: 'slides', slideId }, 'whole slide', bob);
    const reply = await comments.addReply(t.id, 'yes', bob);
    await comments.editComment(t.id, reply.id, 'no');
    await comments.setThreadResolved(t.id, true, bob);
    const [first, second] = comments.listThreadsSync();
    expect(first).toMatchObject({ resolved: true, resolvedBy: bob, anchor: on(el) });
    expect(first.comments.map((c) => c.body)).toEqual(['hello', 'no']);
    expect(first.comments[1].createdAt).toBeGreaterThan(first.createdAt);
    expect(second.anchor).toEqual({ kind: 'slides', slideId });
    expect(await comments.listThreads({ resolved: false })).toHaveLength(1);
    await comments.deleteComment(t.id, reply.id);
    await comments.deleteComment(t.id, first.comments[0].id);
    expect(comments.listThreadsSync().map((x) => x.comments[0].body)).toEqual(['whole slide']);
  });

  it('keeps the thread of a deleted element where the element was, until undo', async () => {
    const { store, comments, slideId, el, on, resolved } = setup();
    await comments.addThread(on(el), 'x', ann);
    store.batch(() => store.updateElementFrame(slideId, el, { x: 1000 }));
    expect(resolved()).toEqual([{ point: { x: 1200, y: 100 }, orphan: false }]);
    store.batch(() => store.removeElements(slideId, [el]));
    expect(resolved()).toEqual([{ point: { x: 1200, y: 100 }, orphan: true }]);
    store.undo();
    expect(resolved()).toEqual([{ point: { x: 1200, y: 100 }, orphan: false }]);
    expect(comments.listThreadsSync()[0].anchor.x).toBe(300);
    store.batch(() => store.removeElement(slideId, el));
    expect(resolved()).toEqual([{ point: { x: 1200, y: 100 }, orphan: true }]);
  });

  it('follows an element into a group, and leaves an ungrouped group behind', async () => {
    const { store, comments, slideId, el, other, on, resolved } = setup();
    await comments.addThread(on(el), 'x', ann);
    let g = '';
    store.batch(() => (g = store.group(slideId, [el, other]).groupId));
    await comments.addThread({ ...on(g), u: 0, v: 1 }, 'group', ann);
    store.batch(() => store.updateElementFrame(slideId, g, { x: 200 }));
    expect(resolved()).toEqual([
      { point: { x: 400, y: 100 }, orphan: false },
      { point: { x: 200, y: 200 }, orphan: false },
    ]);
    store.batch(() => store.ungroup(slideId, g));
    expect(resolved()).toEqual([
      { point: { x: 400, y: 100 }, orphan: false },
      { point: { x: 200, y: 200 }, orphan: true },
    ]);
  });

  it('keeps the thread of a deleted slide, and copies none with a slide', async () => {
    const { store, comments, slideId, el, on, resolved } = setup();
    await comments.addThread(on(el), 'x', ann);
    store.batch(() => store.duplicateSlide(slideId));
    expect(comments.listThreadsSync()).toHaveLength(1);
    store.batch(() => store.removeSlide(slideId));
    expect(resolved()).toEqual([{ point: undefined, orphan: true }]);
    store.undo();
    expect(resolved()).toEqual([{ point: { x: 300, y: 100 }, orphan: false }]);
  });

  it('writes imported threads, with their times', () => {
    const { doc, comments, slideId } = setup();
    doc.update((r) =>
      writeImportedComments(r, [
        {
          id: 't',
          anchor: { kind: 'slides', slideId, x: 1.5, y: 2 },
          comments: [{ id: 'c', author: { userId: 'import:Jane', username: 'Jane' }, body: 'hi', createdAt: 1_600_000_000_000 }],
          resolved: true,
          createdAt: 1_600_000_000_000,
        },
      ]),
    );
    expect(comments.listThreadsSync()).toEqual([
      {
        id: 't',
        anchor: { kind: 'slides', slideId, x: 1.5, y: 2 },
        comments: [{ id: 'c', author: { userId: 'import:Jane', username: 'Jane' }, body: 'hi', createdAt: 1_600_000_000_000 }],
        resolved: true,
        createdAt: 1_600_000_000_000,
      },
    ]);
  });

  it('skips entries of another kind and bad numbers', () => {
    const { doc, comments, slideId } = setup();
    doc.update((r) => {
      Object.assign(r.comments!, {
        junk: 5,
        board: { id: 'board', anchor: { kind: 'board', x: 1, y: 1 }, comments: [], resolved: false, createdAt: 1 },
        odd: { id: 'odd', anchor: { kind: 'slides', slideId, x: 'far', y: 1 }, comments: [], resolved: false, createdAt: 1 },
      });
    });
    expect(comments.listThreadsSync().map((t) => t.anchor)).toEqual([{ kind: 'slides', slideId }]);
  });
});
