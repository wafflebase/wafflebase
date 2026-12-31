import { describe, expect, it } from 'vitest';
import { answerWords, cutAt } from '../../src/fields/answer-words.js';

const words = (text: string) => answerWords(text).map(({ start, end }) => text.slice(start, end));

describe('answerWords', () => {
  it.each([
    ['금 120,000,000원', ['120,000,000']],
    ['02-123-4567, 010-1234-5678', ['02-123-4567', '010-1234-5678']],
    ['2025.12.21.~2027.12.20.', ['2025.12.21', '2027.12.20']],
    ['2025. 1. 2. ~ 2027. 12. 20.', ['2025', '2027', '12', '20', '2025. 1. 2.', '2027. 12. 20.']],
    ['면적 1,234.5㎡ 중 3.5%', ['1,234.5', '3.5%']],
    ["Seán O'Brien <a.b@example.com>", ['Seán', "O'Brien", 'a.b@example.com']],
    ['가나다 1', []],
  ])('finds those of %s', (text, wanted) => expect(words(text)).toEqual(wanted));
});

describe('cutAt', () => {
  const at = (text: string, index: number) => cutAt(text, answerWords(text), index);

  it('tells a cut inside from one at a space', () => {
    expect(at('120,000', 5)).toBe('inside');
    expect(at('2026. 12. 31.', 6)).toBe('at a space');
    expect(at('2026. 12. 31.', 7)).toBe('inside');
    expect(at('가나 120', 3)).toBeUndefined();
    expect(at('120 가나', 4)).toBeUndefined();
  });

  it('allows a hyphen between letters', () => {
    expect(at('Jean-Pierre', 5)).toBeUndefined();
    expect(at('Jean-Pierre', 3)).toBe('inside');
    expect(at('02-1234', 3)).toBe('inside');
  });
});
