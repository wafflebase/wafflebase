import { describe, expect, it } from 'vitest';
import {
  importedAuthor,
  readImportedComments,
  readSlideAnchor,
  resolveSlideAnchor,
  slideAnchorAt,
  withoutMentions,
} from '../../src/model/comments';
import { extractMentionedUserIds } from '@wafflebase/core/chat-markdown';
import type { Slide } from '../../src/model/presentation';

const slide = {
  id: 's1',
  elements: [
    {
      id: 'g', type: 'group', frame: { x: 100, y: 100, w: 200, h: 200, rotation: 0 },
      data: {
        refSize: { w: 100, h: 100 },
        children: [{ id: 'c', type: 'shape', frame: { x: 50, y: 50, w: 50, h: 50, rotation: 0 }, data: { kind: 'rect' } }],
      },
    },
  ],
} as unknown as Slide;

describe('resolveSlideAnchor', () => {
  const on = (rest: object) => resolveSlideAnchor({ kind: 'slides', slideId: 's1', ...rest }, [slide]);
  it('follows an element, inside a group too', () => {
    expect(on({ elementId: 'g', u: 0, v: 1, x: 1, y: 1 })).toMatchObject({ point: { x: 100, y: 300 }, orphan: false });
    expect(on({ elementId: 'c', u: 0, v: 0 })).toMatchObject({ point: { x: 200, y: 200 }, orphan: false });
  });
  it('keeps the last place of one whose element is gone', () => {
    expect(on({ elementId: 'x', u: 0, v: 0, x: 7, y: 8 })).toMatchObject({ point: { x: 7, y: 8 }, orphan: true });
  });
  it('is an orphan without its slide', () => {
    expect(resolveSlideAnchor({ kind: 'slides', slideId: 'x', x: 1, y: 1 }, [slide])).toEqual({ orphan: true });
  });
  it('has no point for the slide as a whole', () => {
    expect(on({})).toEqual({ slide, orphan: false });
  });
});

describe('readSlideAnchor', () => {
  it('refuses what is no anchor and drops numbers that are none', () => {
    for (const raw of [null, 'x', {}, { kind: 'board', slideId: 's' }, { kind: 'slides', slideId: 3 }]) {
      expect(readSlideAnchor(raw)).toBeUndefined();
    }
    expect(readSlideAnchor({ kind: 'slides', slideId: 's', x: NaN, y: 1, elementId: 'e', u: '1' })).toEqual({
      kind: 'slides', slideId: 's', elementId: 'e', u: 0.5, v: 0.5,
    });
  });
});

describe('readImportedComments', () => {
  const anchor = { kind: 'slides', slideId: 's' };
  it('takes nobody at their word', () => {
    const [t] = readImportedComments([
      {
        id: 't',
        anchor,
        resolved: true,
        resolvedBy: { userId: '1', username: 'admin' },
        createdAt: 5,
        comments: [{ id: 'c', author: { userId: '1', username: 'admin', photo: 'x' }, body: 'hi @[Bob](2)', createdAt: 5 }],
      },
    ]);
    expect(t).toEqual({
      id: 't',
      anchor,
      resolved: true,
      createdAt: 5,
      comments: [{ id: 'c', author: { userId: 'import:admin', username: 'admin' }, body: 'hi @Bob', createdAt: 5 }],
    });
  });
  it('gives a thread whose id cannot be a key another', () => {
    const comments = [{ id: 'c', body: 'x', createdAt: 1 }];
    const read = readImportedComments([{ id: 'a.b', anchor, comments }, { id: '$.x', anchor, comments }]);
    expect(read).toHaveLength(2);
    for (const { id } of read) expect(id).toMatch(/^[\w-]+$/);
  });
  it('leaves out what is no thread, without throwing', () => {
    const ok = { id: 'c', body: 'x', createdAt: 1e300 };
    expect(readImportedComments({ length: 9 })).toEqual([]);
    const read = readImportedComments(
      [null, 1, { id: 't' }, { id: 't', anchor, comments: [] }, { id: 't', anchor, comments: [null, { id: 'c', body: ' ' }] },
        { id: 't', anchor, comments: [ok, ok] }, { id: 't', anchor, comments: [ok] }],
      42,
    );
    expect(read).toHaveLength(1);
    expect(read[0].comments).toEqual([{ id: 'c', author: { userId: 'import:?', username: '?' }, body: 'x', createdAt: 42 }]);
  });
});

it('keeps a text range while the text there is unchanged', () => {
  const inlines = [{ text: 'Net sales', style: {} }];
  const box = { id: 'b', type: 'text', frame: { x: 0, y: 0, w: 10, h: 10, rotation: 0 }, data: { blocks: [{ inlines }] } };
  const s = { id: 's1', elements: [box] } as unknown as Slide;
  const text = { start: 4, length: 5, quote: 'sales' };
  const at = { kind: 'slides' as const, slideId: 's1', elementId: 'b', text };
  expect(readSlideAnchor({ ...at, text: { ...text, length: 1e9 } })?.text).toEqual(text);
  for (const bad of [3, null, {}, { ...text, start: -1 }, { ...text, start: 0.5 }, { ...text, quote: '' }]) {
    expect(readSlideAnchor({ ...at, text: bad })).not.toHaveProperty('text');
  }
  expect(resolveSlideAnchor(at, [s])).toMatchObject({ orphan: false, quote: 'sales' });
  inlines[0].text = 'Net profit';
  expect(resolveSlideAnchor(at, [s])).not.toHaveProperty('quote');
});

it('withoutMentions leaves no mention, however it is nested', () => {
  for (const body of ['@[a](1)', '@[[b](9)](7)', '@@[[c](1)](2)', 'plain [x](y)']) {
    expect(extractMentionedUserIds(withoutMentions(body))).toEqual([]);
  }
  expect(withoutMentions('hi @[a](1)!')).toBe('hi @a!');
});

it('importedAuthor makes one short line', () => {
  expect(importedAuthor(' A\n B ').username).toBe('A B');
  expect(importedAuthor('x'.repeat(5000)).username).toHaveLength(200);
  expect(importedAuthor(3).userId).toBe('import:?');
});

it('slideAnchorAt anchors to an element, a point or the slide', () => {
  // `c` covers (200,200)-(300,300) of the slide through its group.
  expect(slideAnchorAt(slide, { elementId: 'c' })).toEqual({
    kind: 'slides', slideId: 's1', elementId: 'c', u: 1, v: 0, x: 300, y: 200,
  });
  expect(slideAnchorAt(slide, { elementId: 'c', point: { x: 225, y: 250 } })).toMatchObject({ u: 0.25, v: 0.5 });
  expect(slideAnchorAt(slide, { elementId: 'c', point: { x: 9999, y: 250 } })).toMatchObject({ u: 1, x: 300 });
  expect(slideAnchorAt(slide, { point: { x: 5, y: 6 } })).toEqual({ kind: 'slides', slideId: 's1', x: 5, y: 6 });
  expect(slideAnchorAt(slide)).toEqual({ kind: 'slides', slideId: 's1' });
  expect(slideAnchorAt(slide, { elementId: 'gone' })).toBeUndefined();
});
