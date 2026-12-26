import { describe, expect, it } from 'vitest';
import { insertReference } from '../../src/formula/formula';

describe('insertReference', () => {
  it('inserts at the caret', () => {
    expect(insertReference('=SUM()', { start: 5, end: 5 }, 'B2')).toEqual({
      text: '=SUM(B2)',
      start: 5,
      end: 7,
    });
  });
  it('replaces the reference the caret touches', () => {
    expect(insertReference('=A1+2', { start: 3, end: 3 }, 'C10').text).toBe('=C10+2');
  });
  it('replaces a selection', () => {
    expect(insertReference('=1+xx', { start: 3, end: 5 }, 'B2').text).toBe('=1+B2');
  });
  it('replaces the span a drag inserted', () => {
    const first = insertReference('=', { start: 1, end: 1 }, 'A1');
    expect(insertReference(first.text, { start: 3, end: 3 }, 'A1:B2', first)).toEqual({
      text: '=A1:B2',
      start: 1,
      end: 6,
    });
  });
});
