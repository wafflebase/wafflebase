import { describe, expect, it } from 'vitest';
import type { Block, Inline } from '@wafflebase/docs';
import { fieldContext, fieldText, liveFieldBlocks, settleFields, withLiveFields } from '../../src/model/fields';
import type { Element } from '../../src/model/element';
import { linkedSlideIndex, readLink, slideHref } from '../../src/model/links';

const now = new Date(2026, 1, 3, 14, 5, 9);
const num: Inline = { text: '9', style: { field: { type: 'slidenum' } } };
const block = (...inlines: Inline[]): Block => ({ id: 'b', type: 'paragraph', inlines, style: {} }) as unknown as Block;
const text = (type: string, lang?: string) => fieldText({ type, lang }, { now });

describe('field text', () => {
  it('writes the forms ECMA-376 lists, in English', () => {
    expect(Array.from({ length: 13 }, (_, i) => text(`datetime${i + 1}`))).toEqual([
      '02/03/2026', 'Tuesday, February 3, 2026', '3 February 2026', 'February 3, 2026', '03-Feb-26',
      'February 26', 'Feb-26', '02/03/2026, 02:05 PM', '02/03/2026, 02:05:09 PM', '14:05', '14:05:09',
      '02:05 PM', '02:05:09 PM',
    ]);
  });

  it("follows the run's language, and survives a bad tag", () => {
    expect(text('datetime3', 'ko-KR')).toBe('2026년 2월 3일');
    expect(text('datetime3', '!!')).toBe('3 February 2026');
    expect(text('footer')).toBeUndefined();
  });

  it('numbers slides from the first number of the deck', () => {
    const slides = [{ id: 'a' }, { id: 'b' }] as never;
    const meta = { title: '', themeId: '', masterId: '' };
    expect(fieldContext({ id: 'b' }, { slides, meta }).slideNumber).toBe(2);
    expect(fieldContext({ id: 'b' }, { slides, meta: { ...meta, firstSlideNumber: 0 } }).slideNumber).toBe(1);
    expect(fieldContext({ id: 'x' }, { slides, meta }).slideNumber).toBeUndefined();
  });
});

describe('live elements', () => {
  const ctx = { now, slideNumber: 4 };
  const body = { blocks: [block(num)] };

  it('reaches shapes, tables, labels and groups, and nothing else', () => {
    const plain = { id: 'p', type: 'text', data: { blocks: [block({ text: 'x', style: {} })] } } as unknown as Element;
    const els = [
      plain,
      { id: 'g', type: 'group', data: { children: [{ id: 's', type: 'shape', data: { kind: 'rect', text: body } }] } },
      { id: 't', type: 'table', data: { rows: [{ cells: [{ body }] }] } },
      { id: 'c', type: 'connector', label: body },
    ] as unknown as Element[];
    const out = withLiveFields(els, ctx);
    expect(out[0]).toBe(plain);
    expect(JSON.stringify(out).match(/"text":"4"/g)).toHaveLength(3);
    expect(withLiveFields([plain], ctx)).toEqual([plain]);
  });

  it('passes over malformed bodies', () => {
    const odd = [
      null,
      { type: 'text', data: { blocks: [null, { inlines: [null, {}] }] } },
      { type: 'text' },
      { type: 'shape' },
      { type: 'connector' },
      { type: 'group', data: {} },
      { type: 'table', data: { rows: [null, {}, { cells: [null, {}] }] } },
      { type: 'table', data: { rows: 'x' } },
    ] as unknown as Element[];
    expect(withLiveFields(odd, ctx)).toBe(odd);
  });
});

describe('editing around a field', () => {
  const stored = [block({ text: 'p. ', style: {} }, num)];
  const shown = liveFieldBlocks(stored, { now, slideNumber: 4 });

  it('stores nothing new when nothing was typed', () => {
    expect(settleFields(structuredClone(shown), stored, shown)).toEqual(stored);
  });

  it('splits off text typed at its ends', () => {
    const [settled] = settleFields([block({ ...num, text: '4 of 9' })], stored, shown);
    expect(settled.inlines).toEqual([num, { text: ' of 9', style: {} }]);
  });

  it('makes a field changed inside ordinary text', () => {
    const [settled] = settleFields([block({ ...num, text: '7' })], stored, shown);
    expect(settled.inlines).toEqual([{ text: '7', style: {} }]);
  });
});

describe('links', () => {
  it('reads back what it writes', () => {
    const target = { kind: 'slide', slideId: 'ppt/slides/slide 1.xml' } as const;
    expect(readLink(slideHref(target))).toEqual(target);
    expect(readLink('#slide:next')).toEqual({ kind: 'jump', jump: 'next' });
    expect(readLink('https://a.b/')).toEqual({ kind: 'url', url: 'https://a.b/' });
  });

  it('refuses anything else', () => {
    for (const bad of ['javascript:alert(1)', '#slide:nowhere', '#slide=', '#slide=%', '', 3, null]) {
      expect(readLink(bad)).toBeUndefined();
    }
  });

  it('reads the end of the show, which is no slide', () => {
    const end = readLink('#slide:end');
    expect(end).toEqual({ kind: 'jump', jump: 'end' });
    expect(linkedSlideIndex(end!, [{ id: 'a' }], 0)).toBe(-1);
  });

  it('jumps over hidden slides', () => {
    const slides = [{ id: 'a', hidden: true }, { id: 'b' }, { id: 'c', hidden: true }, { id: 'd' }] as Array<{ id: string; hidden?: true }>;
    const to = (href: string, from: number) => linkedSlideIndex(readLink(href)!, slides, from);
    expect([to('#slide:next', 1), to('#slide:previous', 3), to('#slide:first', 3), to('#slide:last', 0)]).toEqual([3, 1, 1, 3]);
    expect([to('#slide=c', 0), to('#slide=x', 0), to('#slide:next', 3)]).toEqual([2, -1, -1]);
  });
});
