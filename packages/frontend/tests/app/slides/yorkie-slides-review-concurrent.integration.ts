/**
 * Two people editing a deck's sections and comments at once.
 *
 * Requires a running Yorkie server:
 *   docker compose up -d
 *   YORKIE_RPC_ADDR=http://localhost:8080 pnpm frontend test:integration
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sectionSpans, type SlidesDocument } from '@wafflebase/slides';
import { SlidesCommentStore } from '@/app/slides/comments/slides-comment-store.ts';
import {
  createTwoUserSlides,
  type TwoUserSlidesContext,
} from '../../helpers/two-user-slides-yorkie.ts';

const shouldRun = Boolean(process.env.YORKIE_RPC_ADDR);

/** Each section's name and slides; every slide is in exactly one of them. */
function sections(deck: SlidesDocument) {
  const spans = sectionSpans(deck);
  assert.deepEqual(
    spans.flatMap((s) => deck.slides.slice(s.start, s.start + s.count).map((x) => x.id)),
    deck.slides.map((s) => s.id),
  );
  return spans.map((s) => [
    s.name,
    deck.slides.slice(s.start, s.start + s.count).map((x) => x.id),
  ]);
}

async function withDeck(
  name: string,
  run: (ctx: TwoUserSlidesContext, ids: string[]) => Promise<void>,
) {
  const ctx = await createTwoUserSlides(name);
  try {
    let ids: string[] = [];
    ctx.storeA.batch(() => {
      ids = [0, 1, 2, 3].map(() => ctx.storeA.addSlide('blank'));
    });
    await ctx.sync();
    await run(ctx, ids);
  } finally {
    await ctx.cleanup();
  }
}

/** Both peers show the same sections, over the same valid slide list. */
function converged({ storeA, storeB }: TwoUserSlidesContext) {
  const a = sections(storeA.read());
  assert.deepEqual(sections(storeB.read()), a);
  return a;
}

describe('concurrent sections', { skip: !shouldRun }, () => {
  it('A renames a section while B moves a slide into it', () =>
    withDeck('section-rename-move', async (ctx, ids) => {
      let id = '';
      ctx.storeA.batch(() => (id = ctx.storeA.addSection(ids[2], 'Old')));
      await ctx.sync();
      ctx.storeA.batch(() => ctx.storeA.renameSection(id, 'New'));
      ctx.storeB.batch(() => ctx.storeB.moveSlides([ids[0]], 3, id));
      await ctx.sync();
      const last = converged(ctx).at(-1)!;
      assert.equal(last[0], 'New');
      assert.deepEqual(new Set(last[1]), new Set([ids[0], ids[2], ids[3]]));
    }));

  it('A deletes a section while B adds a slide to it', () =>
    withDeck('section-remove-add', async (ctx, ids) => {
      let id = '';
      ctx.storeA.batch(() => (id = ctx.storeA.addSection(ids[2], 'Gone')));
      await ctx.sync();
      ctx.storeA.batch(() => ctx.storeA.removeSection(id));
      ctx.storeB.batch(() => ctx.storeB.addSlide('title', 3));
      await ctx.sync();
      const after = converged(ctx);
      assert.equal(after.length, 1);
      assert.equal(after[0][1].length, 5);
    }));

  it('both add the first section', () =>
    withDeck('section-add-add', async (ctx, ids) => {
      ctx.storeA.batch(() => ctx.storeA.addSection(ids[1], 'A'));
      ctx.storeB.batch(() => ctx.storeB.addSection(ids[2], 'B'));
      await ctx.sync();
      const names = converged(ctx).map(([name]) => name);
      assert.ok(names.includes('A') && names.includes('B'));
    }));

  it('A moves a section while B moves a slide out of it', () =>
    withDeck('section-move-slide-move', async (ctx, ids) => {
      let id = '';
      ctx.storeA.batch(() => (id = ctx.storeA.addSection(ids[2], 'S')));
      await ctx.sync();
      ctx.storeA.batch(() => ctx.storeA.moveSection(id, 0));
      ctx.storeB.batch(() => ctx.storeB.moveSlides([ids[3]], 0));
      await ctx.sync();
      converged(ctx);
    }));
});

describe('concurrent slide comments', { skip: !shouldRun }, () => {
  const ann = { userId: '1', username: 'ann' };
  const bob = { userId: '2', username: 'bob' };

  it('both reply, and one resolves: nothing is lost', () =>
    withDeck('comment-reply-reply', async (ctx, ids) => {
      const a = new SlidesCommentStore(ctx.docA);
      const b = new SlidesCommentStore(ctx.docB);
      const { id } = await a.addThread({ kind: 'slides', slideId: ids[0] }, 'root', ann);
      await ctx.sync();
      await a.addReply(id, 'from ann', ann);
      await b.addReply(id, 'from bob', bob);
      await b.setThreadResolved(id, true, bob);
      await ctx.sync();
      const [thread] = a.listThreadsSync();
      assert.deepEqual(b.listThreadsSync(), [thread]);
      assert.equal(thread.resolved, true);
      assert.deepEqual(
        new Set(thread.comments.map((c) => c.body)),
        new Set(['root', 'from ann', 'from bob']),
      );
    }));

  it('A comments on an element while B deletes it: the thread stays', () =>
    withDeck('comment-vs-delete', async (ctx, ids) => {
      let el = '';
      ctx.storeA.batch(() => {
        el = ctx.storeA.addElement(ids[0], {
          type: 'shape',
          frame: { x: 0, y: 0, w: 100, h: 100, rotation: 0 },
          data: { kind: 'rect' },
        });
      });
      await ctx.sync();
      const a = new SlidesCommentStore(ctx.docA);
      const b = new SlidesCommentStore(ctx.docB);
      await a.addThread(
        { kind: 'slides', slideId: ids[0], elementId: el, u: 1, v: 0, x: 100, y: 0 },
        'about this',
        ann,
      );
      ctx.storeB.batch(() => ctx.storeB.removeElement(ids[0], el));
      await ctx.sync();
      assert.equal(ctx.storeA.read().slides[0].elements.length, 0);
      const [thread] = b.listThreadsSync();
      assert.deepEqual(a.listThreadsSync(), [thread]);
      // The place it had is in the anchor, for the pin of the deleted element.
      assert.deepEqual([thread.anchor.x, thread.anchor.y], [100, 0]);
    }));

  it('A deletes the slide while B replies: the thread stays', () =>
    withDeck('comment-vs-slide-delete', async (ctx, ids) => {
      const a = new SlidesCommentStore(ctx.docA);
      const b = new SlidesCommentStore(ctx.docB);
      const { id } = await a.addThread({ kind: 'slides', slideId: ids[0] }, 'root', ann);
      await ctx.sync();
      ctx.storeA.batch(() => ctx.storeA.removeSlide(ids[0]));
      await b.addReply(id, 'still here', bob);
      await ctx.sync();
      assert.equal(a.listThreadsSync()[0].comments.length, 2);
      assert.deepEqual(a.listThreadsSync(), b.listThreadsSync());
    }));
});
