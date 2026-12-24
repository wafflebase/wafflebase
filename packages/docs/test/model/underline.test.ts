import { describe, expect, it } from 'vitest';
import {
  coarseUnderline, exactUnderline, isUnderlineKind, scriptShift, underlineSpans, underlineStrokes, wavePoints,
} from '../../src/model/underline';

describe('exactUnderline', () => {
  it('trusts a kind only while the coarse style agrees', () => {
    expect(exactUnderline({ underlineStyle: 'dashed', underlineKind: 'dotDash' })).toBe('dotDash');
    expect(exactUnderline({ underlineKind: 'words' })).toBe('words');
    expect(exactUnderline({ underlineStyle: 'wavy', underlineKind: 'dotDash' })).toBeUndefined();
  });

  it('leaves the lines of the editor to it, unless they have a width', () => {
    expect(exactUnderline({ underline: true, underlineStyle: 'heavy' })).toBeUndefined();
    expect(exactUnderline({ underlineStyle: 'heavy', underlineWidth: 2 })).toBe('heavy');
    expect(exactUnderline({ underlineWidth: 2 })).toBe('sng');
  });

  it('knows no inherited names', () => {
    for (const v of ['constructor', 'toString', '', 7, null]) expect(isUnderlineKind(v)).toBe(false);
    expect(coarseUnderline('dashLongHeavy')).toBe('dashed');
  });
});

describe('underlineStrokes', () => {
  it('tells every kind apart', () => {
    const kinds = [
      'sng', 'dbl', 'heavy', 'dotted', 'dottedHeavy', 'dash', 'dashHeavy', 'dashLong', 'dashLongHeavy',
      'dotDash', 'dotDashHeavy', 'dotDotDash', 'dotDotDashHeavy', 'wavy', 'wavyHeavy', 'wavyDbl',
    ] as const;
    expect(new Set(kinds.map((k) => JSON.stringify(underlineStrokes(k, 40)))).size).toBe(kinds.length);
    expect(underlineStrokes('dbl', 40)).toHaveLength(2);
    expect(underlineStrokes('dash', 40, 3)[0]).toMatchObject({ width: 3, dash: [12, 9] });
  });

  it('keeps a wave in step from one word to the next', () => {
    const wave = { amplitude: 2, period: 12 };
    const [end, start] = [wavePoints(0, 30, 5, wave).at(-1), wavePoints(30, 50, 5, wave)[0]];
    expect(end).toEqual(start);
    expect(wavePoints(0, 1e9, 0, wave).length).toBeLessThan(5000);
  });
});

it('spans the words of a run, not its spaces', () => {
  const offsets = [5, 10, 15, 20, 25];
  expect(underlineSpans('words', 'ab cd', 25, offsets)).toEqual([[0, 10], [15, 25]]);
  expect(underlineSpans('sng', 'ab cd', 25, offsets)).toEqual([[0, 25]]);
  expect(underlineSpans('words', '  ', 10)).toEqual([]);
});

it('shifts a script as far as stored, in the direction it is set to', () => {
  expect(scriptShift({ superscript: true })).toBe(0.4);
  expect(scriptShift({ subscript: true })).toBe(-0.2);
  expect(scriptShift({ superscript: true, baselineShift: 0.6 })).toBe(0.6);
  expect(scriptShift({ subscript: true, baselineShift: 0.6 })).toBe(-0.2);
  expect(scriptShift({ baselineShift: 0.6 })).toBe(0);
});
