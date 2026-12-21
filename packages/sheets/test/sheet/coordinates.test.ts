import { describe, it, expect } from 'vitest';
import {
  parseRef,
  parseRange,
  rangeOf,
  toSrefs,
  toBorderRanges,
} from '../../src/model/core/coordinates';
import { Grid, Range } from '../../src/model/core/types';

describe('parseRef', () => {
  it('should parse the Sref and return the Ref', () => {
    expect(parseRef('A1')).toEqual({ r: 1, c: 1 });
    expect(parseRef('Z100')).toEqual({ r: 100, c: 26 });
    expect(parseRef('AB1')).toEqual({ r: 1, c: 28 });
  });

  it('should throw an error for invalid Sref', () => {
    expect(() => parseRef('A')).toThrowError('Invalid Reference');
    expect(() => parseRef('@')).toThrowError('Invalid Reference');
    expect(() => parseRef('1A')).toThrowError('Invalid Reference');
  });
});

describe('parseRange', () => {
  it('should parse the Srng and return the Range', () => {
    expect(parseRange('A1:B3')).toEqual([
      { r: 1, c: 1 },
      { r: 3, c: 2 },
    ]);

    expect(parseRange('A1:A1')).toEqual([
      { r: 1, c: 1 },
      { r: 1, c: 1 },
    ]);
  });
});

describe('toSrefs', () => {
  it('should convert the set of Srefs to a generator of Ref', () => {
    const references = new Set(['A1', 'B2', 'C3']);
    const srefs = toSrefs(references);
    expect(srefs.next().value).toEqual('A1');
    expect(srefs.next().value).toEqual('B2');
    expect(srefs.next().value).toEqual('C3');
  });

  it('should convert the set of Srng to a generator of Sref', () => {
    const references = new Set(['A1:B2']);
    const srefs = toSrefs(references);
    expect(srefs.next().value).toEqual('A1');
    expect(srefs.next().value).toEqual('B1');
    expect(srefs.next().value).toEqual('A2');
    expect(srefs.next().value).toEqual('B2');
  });

  it('should strip absolute markers so every reference is a plain Sref', () => {
    expect(Array.from(toSrefs(['$A$2', '$A2', 'A$2']))).toEqual([
      'A2',
      'A2',
      'A2',
    ]);
    expect(Array.from(toSrefs(['$A$1:$A$2']))).toEqual(['A1', 'A2']);
    expect(Array.from(toSrefs(['SHEET2!$B$3']))).toEqual(['SHEET2!B3']);
    expect(Array.from(toSrefs(['SHEET2!$A$1:A$2']))).toEqual([
      'SHEET2!A1',
      'SHEET2!A2',
    ]);
  });
});

describe('toBorderRanges', () => {
  it('should return the border ranges for the given range', () => {
    const range: Range = [
      { r: 2, c: 2 },
      { r: 3, c: 3 },
    ];

    const dimension: Range = [
      { r: 1, c: 1 },
      { r: 4, c: 4 },
    ];

    expect(toBorderRanges(range, dimension)).toEqual([
      [
        { r: 1, c: 2 },
        { r: 1, c: 3 },
      ],
      [
        { r: 4, c: 2 },
        { r: 4, c: 3 },
      ],
      [
        { r: 2, c: 1 },
        { r: 3, c: 1 },
      ],
      [
        { r: 2, c: 4 },
        { r: 3, c: 4 },
      ],
    ]);
  });

  it('should exclude the border ranges that are outside the dimension', () => {
    const range: Range = [
      { r: 1, c: 1 },
      { r: 1, c: 1 },
    ];

    const dimension: Range = [
      { r: 1, c: 1 },
      { r: 1, c: 1 },
    ];

    expect(toBorderRanges(range, dimension)).toEqual([]);
  });
});

describe('rangeOf', () => {
  it('should return the bounding range of the grid', () => {
    const grid: Grid = new Map([
      ['B3', {}],
      ['D2', {}],
      ['C5', {}],
    ]);

    expect(rangeOf(grid)).toEqual([
      { r: 2, c: 2 },
      { r: 5, c: 4 },
    ]);
  });

  it('should not overflow the stack on a grid with many cells', () => {
    // A grid holds one key per cell, so folding the bounds must not spread one
    // argument per cell into `Math.min`/`Math.max` — a full-column paste is
    // already past the engine's argument limit.
    const grid: Grid = new Map();
    for (let r = 1; r <= 200000; r++) {
      grid.set(`A${r}`, {});
    }

    expect(rangeOf(grid)).toEqual([
      { r: 1, c: 1 },
      { r: 200000, c: 1 },
    ]);
  });
});
