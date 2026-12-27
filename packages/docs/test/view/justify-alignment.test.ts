import { describe, it, expect } from 'vitest';
import { applyAlignment, type LayoutLine, type LayoutRun } from '../../src/view/layout.js';

function line(texts: string[]): LayoutLine {
  let x = 0;
  const runs = texts.map((text, i) => {
    const run = {
      inline: { text, style: {} },
      text,
      x,
      width: text.length * 10,
      inlineIndex: i,
      charStart: 0,
      charEnd: text.length,
      charOffsets: [],
    } as LayoutRun;
    x += run.width;
    return run;
  });
  return { runs, width: x } as unknown as LayoutLine;
}

describe('applyAlignment justify', () => {
  it('stretches word gaps only, not style splits inside a word', () => {
    // "달러" + "로, " is one word split by a style change; " 49억" starts a word.
    const l = line(['달러', '로, ', '무역', '는', ' 49억']);
    applyAlignment(l, 200, 'justify', false);
    const xs = l.runs.map((r) => r.x);
    // 80 px of slack over two word gaps (after "로, " and before " 49억").
    expect(xs).toEqual([0, 20, 90, 110, 160]);
    expect(l.width).toBe(200);
  });

  it('falls back to every run boundary when the line has no word gap', () => {
    const l = line(['가나', '다라']);
    applyAlignment(l, 60, 'justify', false);
    expect(l.runs.map((r) => r.x)).toEqual([0, 40]);
  });

  it('ends at the margin when more than one run of spaces follows the text', () => {
    const l = line(['a ', 'b', ' ', ' ']);
    applyAlignment(l, 100, 'justify', false);
    expect(l.runs.map((r) => r.x)).toEqual([0, 90, 100, 110]);
  });

  it('leaves the last line alone', () => {
    const l = line(['a ', 'b']);
    applyAlignment(l, 100, 'justify', true);
    expect(l.runs.map((r) => r.x)).toEqual([0, 20]);
  });
});
