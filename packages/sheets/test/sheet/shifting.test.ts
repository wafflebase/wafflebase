import { describe, it, expect } from 'vitest';
import {
  shiftRef,
  shiftSref,
  shiftFormula,
  shiftGrid,
  shiftDimensionMap,
  relocateFormula,
  redirectFormula,
  shiftA1Range,
  shiftColumnLabel,
  moveA1Range,
  moveColumnLabel,
  moveFormula,
} from '../../src/model/worksheet/shifting';
import {
  parseColumnLabel,
  toColumnLabel,
} from '../../src/model/core/coordinates';
import { Grid } from '../../src/model/core/types';

describe('parseColumnLabel', () => {
  it('should parse single letter columns', () => {
    expect(parseColumnLabel('A')).toBe(1);
    expect(parseColumnLabel('B')).toBe(2);
    expect(parseColumnLabel('Z')).toBe(26);
  });

  it('should parse multi-letter columns', () => {
    expect(parseColumnLabel('AA')).toBe(27);
    expect(parseColumnLabel('AZ')).toBe(52);
    expect(parseColumnLabel('BA')).toBe(53);
  });

  it('should be case-insensitive', () => {
    expect(parseColumnLabel('a')).toBe(1);
    expect(parseColumnLabel('az')).toBe(52);
  });

  it('should round-trip with toColumnLabel', () => {
    for (let i = 1; i <= 100; i++) {
      expect(parseColumnLabel(toColumnLabel(i))).toBe(i);
    }
  });
});

describe('shiftRef', () => {
  describe('insert (count > 0)', () => {
    it('should shift row refs at or after index', () => {
      expect(shiftRef({ r: 3, c: 1 }, 'row', 2, 1)).toEqual({ r: 4, c: 1 });
    });

    it('should shift row ref exactly at index', () => {
      expect(shiftRef({ r: 2, c: 1 }, 'row', 2, 1)).toEqual({ r: 3, c: 1 });
    });

    it('should not shift row refs before index', () => {
      expect(shiftRef({ r: 1, c: 1 }, 'row', 2, 1)).toEqual({ r: 1, c: 1 });
    });

    it('should shift column refs at or after index', () => {
      expect(shiftRef({ r: 1, c: 3 }, 'column', 2, 1)).toEqual({ r: 1, c: 4 });
    });

    it('should not shift column refs before index', () => {
      expect(shiftRef({ r: 1, c: 1 }, 'column', 2, 1)).toEqual({ r: 1, c: 1 });
    });

    it('should shift by count > 1', () => {
      expect(shiftRef({ r: 5, c: 1 }, 'row', 3, 3)).toEqual({ r: 8, c: 1 });
    });
  });

  describe('delete (count < 0)', () => {
    it('should return null for ref in deleted zone', () => {
      expect(shiftRef({ r: 2, c: 1 }, 'row', 2, -1)).toBeNull();
    });

    it('should return null for ref in multi-row deleted zone', () => {
      expect(shiftRef({ r: 3, c: 1 }, 'row', 2, -2)).toBeNull();
    });

    it('should shift row refs after deleted zone', () => {
      expect(shiftRef({ r: 4, c: 1 }, 'row', 2, -1)).toEqual({ r: 3, c: 1 });
    });

    it('should not shift row refs before deleted zone', () => {
      expect(shiftRef({ r: 1, c: 1 }, 'row', 2, -1)).toEqual({ r: 1, c: 1 });
    });

    it('should return null for column ref in deleted zone', () => {
      expect(shiftRef({ r: 1, c: 2 }, 'column', 2, -1)).toBeNull();
    });

    it('should shift column refs after deleted zone', () => {
      expect(shiftRef({ r: 1, c: 3 }, 'column', 2, -1)).toEqual({ r: 1, c: 2 });
    });
  });
});

describe('shiftSref', () => {
  it('should shift a string ref', () => {
    expect(shiftSref('A2', 'row', 2, 1)).toBe('A3');
  });

  it('should return null for deleted ref', () => {
    expect(shiftSref('A2', 'row', 2, -1)).toBeNull();
  });

  it('should shift column ref', () => {
    expect(shiftSref('B1', 'column', 2, 1)).toBe('C1');
  });
});

describe('shiftFormula', () => {
  it('should shift single reference in formula', () => {
    expect(shiftFormula('=A1+A2', 'row', 2, 1)).toBe('=A1+A3');
  });

  it('should shift multiple references in formula', () => {
    expect(shiftFormula('=A2+B2', 'row', 2, 1)).toBe('=A3+B3');
  });

  it('should shift range reference in formula', () => {
    expect(shiftFormula('=SUM(A2:A5)', 'row', 2, 1)).toBe('=SUM(A3:A6)');
  });

  it('should replace deleted ref with #REF!', () => {
    expect(shiftFormula('=A2+B1', 'row', 2, -1)).toBe('=#REF!+B1');
  });

  it('should replace deleted range endpoint with #REF!', () => {
    expect(shiftFormula('=SUM(A2:A3)', 'row', 2, -1)).toBe('=SUM(#REF!)');
  });

  it('should shift column references', () => {
    expect(shiftFormula('=B1+C1', 'column', 2, 1)).toBe('=C1+D1');
  });

  it('should not shift refs before index', () => {
    expect(shiftFormula('=A1+A3', 'row', 3, 1)).toBe('=A1+A4');
  });
});

describe('shiftGrid', () => {
  it('should shift all cells on insert', () => {
    const grid: Grid = new Map([
      ['A1', { v: '10' }],
      ['A2', { v: '20' }],
      ['A3', { v: '30' }],
    ]);

    const result = shiftGrid(grid, 'row', 2, 1);

    expect(result.get('A1')).toEqual({ v: '10' });
    expect(result.get('A3')).toEqual({ v: '20' });
    expect(result.get('A4')).toEqual({ v: '30' });
    expect(result.has('A2')).toBe(false);
    expect(result.size).toBe(3);
  });

  it('should remove deleted cells', () => {
    const grid: Grid = new Map([
      ['A1', { v: '10' }],
      ['A2', { v: '20' }],
      ['A3', { v: '30' }],
    ]);

    const result = shiftGrid(grid, 'row', 2, -1);

    expect(result.get('A1')).toEqual({ v: '10' });
    expect(result.get('A2')).toEqual({ v: '30' });
    expect(result.has('A3')).toBe(false);
    expect(result.size).toBe(2);
  });

  it('should update formulas within shifted cells', () => {
    const grid: Grid = new Map([
      ['A1', { v: '10' }],
      ['A2', { v: '20' }],
      ['A3', { v: '30', f: '=A1+A2' }],
    ]);

    const result = shiftGrid(grid, 'row', 2, 1);

    expect(result.get('A4')?.f).toBe('=A1+A3');
  });

  it('should shift column cells', () => {
    const grid: Grid = new Map([
      ['A1', { v: '10' }],
      ['B1', { v: '20' }],
      ['C1', { v: '30' }],
    ]);

    const result = shiftGrid(grid, 'column', 2, 1);

    expect(result.get('A1')).toEqual({ v: '10' });
    expect(result.get('C1')).toEqual({ v: '20' });
    expect(result.get('D1')).toEqual({ v: '30' });
    expect(result.has('B1')).toBe(false);
    expect(result.size).toBe(3);
  });
});

describe('relocateFormula', () => {
  it('should shift references by positive delta', () => {
    expect(relocateFormula('=A1+B2', 2, 1)).toBe('=B3+C4');
  });

  it('should shift range references', () => {
    expect(relocateFormula('=SUM(A1:B3)', 1, 1)).toBe('=SUM(B2:C4)');
  });

  it('should return #REF! when row goes below 1', () => {
    expect(relocateFormula('=A1+B2', -1, 0)).toBe('=#REF!+B1');
  });

  it('should return #REF! when column goes below 1', () => {
    expect(relocateFormula('=A1+B2', 0, -1)).toBe('=#REF!+A2');
  });

  it('should return #REF! for range when endpoint goes below 1', () => {
    expect(relocateFormula('=SUM(A1:B3)', -1, 0)).toBe('=SUM(#REF!)');
  });

  it('should be identity when delta is zero', () => {
    expect(relocateFormula('=A1+B2', 0, 0)).toBe('=A1+B2');
  });

  it('should shift negative deltas correctly', () => {
    expect(relocateFormula('=C3+D4', -1, -1)).toBe('=B2+C3');
  });

  it('should handle function calls with references', () => {
    expect(relocateFormula('=SUM(A1,B2,C3)', 1, 0)).toBe('=SUM(A2,B3,C4)');
  });
});

describe('shiftDimensionMap', () => {
  it('should shift keys at or after index on insert', () => {
    const map = new Map([
      [1, 50],
      [3, 80],
      [5, 120],
    ]);
    const result = shiftDimensionMap(map, 3, 1);

    expect(result.get(1)).toBe(50);
    expect(result.has(3)).toBe(false);
    expect(result.get(4)).toBe(80);
    expect(result.get(6)).toBe(120);
    expect(result.size).toBe(3);
  });

  it('should not shift keys before index on insert', () => {
    const map = new Map([
      [1, 50],
      [2, 80],
    ]);
    const result = shiftDimensionMap(map, 3, 1);

    expect(result.get(1)).toBe(50);
    expect(result.get(2)).toBe(80);
    expect(result.size).toBe(2);
  });

  it('should drop keys in deleted zone on delete', () => {
    const map = new Map([
      [1, 50],
      [2, 80],
      [3, 120],
    ]);
    const result = shiftDimensionMap(map, 2, -1);

    expect(result.get(1)).toBe(50);
    expect(result.get(2)).toBe(120); // key 3 shifted to 2
    expect(result.has(3)).toBe(false);
    expect(result.size).toBe(2);
  });

  it('should drop multiple keys in deleted zone', () => {
    const map = new Map([
      [2, 80],
      [3, 90],
      [5, 120],
    ]);
    const result = shiftDimensionMap(map, 2, -2);

    expect(result.has(2)).toBe(false);
    expect(result.get(3)).toBe(120); // key 5 shifted to 3
    expect(result.size).toBe(1);
  });

  it('should return empty map when all keys are in deleted zone', () => {
    const map = new Map([[2, 80]]);
    const result = shiftDimensionMap(map, 2, -1);

    expect(result.size).toBe(0);
  });

  it('should handle empty map', () => {
    const map = new Map<number, number>();
    const result = shiftDimensionMap(map, 2, 1);

    expect(result.size).toBe(0);
  });
});

describe('absolute reference ($) support in relocateFormula', () => {
  it('should not shift fully absolute ref ($A$1)', () => {
    expect(relocateFormula('=$A$1+B1', 1, 1)).toBe('=$A$1+C2');
  });

  it('should fix column only ($A1)', () => {
    expect(relocateFormula('=$A1+B1', 1, 1)).toBe('=$A2+C2');
  });

  it('should fix row only (A$1)', () => {
    expect(relocateFormula('=A$1+B1', 1, 1)).toBe('=B$1+C2');
  });

  it('should handle mixed refs in one formula', () => {
    expect(relocateFormula('=A$1+$B2', 1, 1)).toBe('=B$1+$B3');
  });

  it('should preserve $ in range references', () => {
    expect(relocateFormula('=SUM($A$1:$B$3)', 2, 0)).toBe('=SUM($A$1:$B$3)');
  });

  it('should shift only relative parts of a range', () => {
    expect(relocateFormula('=SUM($A1:B$3)', 1, 1)).toBe('=SUM($A2:C$3)');
  });

  it('should return #REF! when relative part goes below 1', () => {
    expect(relocateFormula('=A$1', 0, -1)).toBe('=#REF!');
  });

  it('should be identity when delta is zero', () => {
    expect(relocateFormula('=$A$1+$B2', 0, 0)).toBe('=$A$1+$B2');
  });
});

describe('absolute reference ($) preservation in shiftFormula', () => {
  it('should shift absolute refs on insert and preserve $ markers', () => {
    expect(shiftFormula('=$A$1', 'row', 1, 1)).toBe('=$A$2');
  });

  it('should preserve mixed $ markers after row insert', () => {
    expect(shiftFormula('=A$1+$B2', 'row', 1, 2)).toBe('=A$3+$B4');
  });

  it('should preserve $ markers after column insert', () => {
    expect(shiftFormula('=$A1', 'column', 1, 1)).toBe('=$B1');
  });

  it('should preserve $ in range after insert', () => {
    expect(shiftFormula('=SUM($A$1:$B$3)', 'row', 1, 1)).toBe('=SUM($A$2:$B$4)');
  });
});

describe('absolute reference ($) preservation in redirectFormula', () => {
  it('should preserve $ markers when redirecting single ref', () => {
    const refMap = new Map([['A1', 'C1']]);
    expect(redirectFormula('=$A$1', refMap)).toBe('=$C$1');
  });

  it('should preserve mixed $ markers when redirecting', () => {
    const refMap = new Map([['A1', 'C3']]);
    expect(redirectFormula('=$A1', refMap)).toBe('=$C3');
  });

  it('should preserve $ in range redirect', () => {
    const refMap = new Map([['A1', 'C1'], ['B3', 'D3']]);
    expect(redirectFormula('=SUM($A$1:B$3)', refMap)).toBe('=SUM($C$1:D$3)');
  });
});

describe('cross-sheet refs in shift/move/relocate', () => {
  it('should NOT shift cross-sheet refs in shiftFormula', () => {
    expect(shiftFormula('=Sheet2!A1+A2', 'row', 2, 1)).toBe('=Sheet2!A1+A3');
  });

  it('should NOT shift cross-sheet range refs in shiftFormula', () => {
    expect(shiftFormula('=SUM(Sheet2!A1:A3)', 'row', 1, 1)).toBe(
      '=SUM(Sheet2!A1:A3)',
    );
  });

  it('should NOT relocate cross-sheet refs in relocateFormula', () => {
    expect(relocateFormula('=Sheet2!A1+A1', 1, 0)).toBe('=Sheet2!A1+A2');
  });

  it('should NOT relocate cross-sheet range refs in relocateFormula', () => {
    expect(relocateFormula('=SUM(Sheet2!A1:A3)+A1', 1, 0)).toBe(
      '=SUM(Sheet2!A1:A3)+A2',
    );
  });
});

describe('shiftColumnLabel', () => {
  describe('insert (count > 0)', () => {
    it('should shift column at index forward', () => {
      expect(shiftColumnLabel('B', 2, 1)).toBe('C');
    });

    it('should not shift column before index', () => {
      expect(shiftColumnLabel('A', 3, 1)).toBe('A');
    });

    it('should shift column after index forward', () => {
      expect(shiftColumnLabel('D', 2, 2)).toBe('F');
    });
  });

  describe('delete (count < 0)', () => {
    it('should return null when column is in deleted zone', () => {
      expect(shiftColumnLabel('B', 2, -1)).toBeNull();
    });

    it('should shift column after deleted zone backward', () => {
      expect(shiftColumnLabel('C', 2, -1)).toBe('B');
    });

    it('should not shift column before deleted zone', () => {
      expect(shiftColumnLabel('A', 3, -1)).toBe('A');
    });

    it('should return null for column in multi-delete zone', () => {
      expect(shiftColumnLabel('C', 2, -2)).toBeNull();
    });
  });
});

describe('shiftA1Range', () => {
  describe('row insert', () => {
    it('should expand range when inserting within it', () => {
      expect(shiftA1Range('A1:D10', 'row', 5, 2)).toBe('A1:D12');
    });

    it('should shift range entirely below insertion', () => {
      expect(shiftA1Range('A3:B5', 'row', 1, 1)).toBe('A4:B6');
    });

    it('should not change range entirely above insertion', () => {
      expect(shiftA1Range('A1:D10', 'row', 20, 1)).toBe('A1:D10');
    });
  });

  describe('column insert', () => {
    it('should expand range when inserting within it', () => {
      expect(shiftA1Range('A1:D10', 'column', 2, 1)).toBe('A1:E10');
    });
  });

  describe('row delete', () => {
    it('should shrink range when deleting within it', () => {
      expect(shiftA1Range('A1:D10', 'row', 3, -3)).toBe('A1:D7');
    });

    it('should return null when range is fully deleted', () => {
      expect(shiftA1Range('A1:D10', 'row', 1, -10)).toBeNull();
    });

    it('should shift range after deleted zone', () => {
      expect(shiftA1Range('A5:D10', 'row', 1, -2)).toBe('A3:D8');
    });

    it('should clamp start when start rows are deleted', () => {
      // Delete rows 1-3 from "A1:D10" → start clamps to row 1, end shifts to row 7
      expect(shiftA1Range('A1:D10', 'row', 1, -3)).toBe('A1:D7');
    });

    it('should clamp end when end rows are deleted', () => {
      // Delete rows 8-10 from "A1:D10" → end clamps to row 7
      expect(shiftA1Range('A1:D10', 'row', 8, -3)).toBe('A1:D7');
    });

    it('should clamp both endpoints for large deletion overlapping range', () => {
      // Delete rows 3-12 from "A5:D10" → start clamps to 3, end clamps to 2 → null
      expect(shiftA1Range('A5:D10', 'row', 3, -10)).toBeNull();
    });
  });

  describe('column delete', () => {
    it('should shrink range when deleting within it', () => {
      expect(shiftA1Range('A1:D10', 'column', 2, -1)).toBe('A1:C10');
    });

    it('should return null when range is fully deleted', () => {
      expect(shiftA1Range('A1:D10', 'column', 1, -4)).toBeNull();
    });

    it('should clamp start when start columns are deleted', () => {
      // Delete cols 1-2 (A-B) from "A1:D10" → start clamps to col 1, end shifts to col 2
      expect(shiftA1Range('A1:D10', 'column', 1, -2)).toBe('A1:B10');
    });

    it('should clamp end when end columns are deleted', () => {
      // Delete cols 3-4 (C-D) from "A1:D10" → end clamps to col 2
      expect(shiftA1Range('A1:D10', 'column', 3, -2)).toBe('A1:B10');
    });
  });
});

describe('moveColumnLabel', () => {
  it('should remap column in moved block', () => {
    expect(moveColumnLabel('B', 2, 1, 4)).toBe('C');
  });

  it('should remap column in shifted region', () => {
    expect(moveColumnLabel('C', 2, 1, 4)).toBe('B');
  });

  it('should not change column outside affected region', () => {
    expect(moveColumnLabel('A', 2, 1, 4)).toBe('A');
  });
});

describe('moveA1Range', () => {
  it('should remap range endpoints on row move', () => {
    expect(moveA1Range('A2:D2', 'row', 2, 1, 5)).toBe('A4:D4');
  });

  it('should remap range endpoints on column move', () => {
    expect(moveA1Range('A1:A10', 'column', 1, 1, 4)).toBe('C1:C10');
  });

  it('should not change range outside affected region', () => {
    expect(moveA1Range('A5:D8', 'row', 10, 1, 1)).toBe('A6:D9');
  });

  it('should normalize inverted range when move splits it', () => {
    // Move col 3 (C) to col 10. "C1:D10" → start C→I, end D→C → inverted.
    // Should normalize to "C1:I10".
    expect(moveA1Range('C1:D10', 'column', 3, 1, 10)).toBe('C1:I10');
  });
});

describe('LOG10 is a function before a parenthesis', () => {
  it('keeps its name when the formula moves', () => {
    expect(relocateFormula('=LOG10(A1)', 1, 0)).toBe('=LOG10(A2)');
    expect(relocateFormula('=log10 (A1)', 1, 0)).toBe('=log10 (A2)');
    expect(shiftFormula('=LOG10(A5)', 'row', 2, 1)).toBe('=LOG10(A6)');
    expect(moveFormula('=LOG10(A1)', 'row', 10, 1, 1)).toBe('=LOG10(A2)');
  });

  it('is still a cell anywhere else', () => {
    expect(relocateFormula('=LOG10+SUM(LOG10:LOG12)', 1, 0)).toBe('=LOG11+SUM(LOG11:LOG13)');
    expect(relocateFormula('=$LOG$10', 1, 0)).toBe('=$LOG$10');
  });
});

describe('whole-column, whole-row and open-ended ranges', () => {
  it('relocates only the parts a reference has', () => {
    expect(relocateFormula('=SUM(A:A)', 3, 1)).toBe('=SUM(B:B)');
    expect(relocateFormula('=SUM($A:B)', 3, 1)).toBe('=SUM($A:C)');
    expect(relocateFormula('=SUM(1:$2)', 3, 1)).toBe('=SUM(4:$2)');
    expect(relocateFormula('=SUM(A2:A)', 3, 1)).toBe('=SUM(B5:B)');
    expect(relocateFormula('=SUM(A:A)', 0, -1)).toBe('=SUM(#REF!)');
    expect(relocateFormula('=SUM(A:A)', -5, 0)).toBe('=SUM(A:A)');
  });

  it('shifts them when rows or columns are inserted or deleted', () => {
    expect(shiftFormula('=SUM(B:B)', 'row', 1, 1)).toBe('=SUM(B:B)');
    expect(shiftFormula('=SUM(B:B)', 'column', 1, 1)).toBe('=SUM(C:C)');
    expect(shiftFormula('=SUM(B:B)', 'column', 2, -1)).toBe('=SUM(#REF!)');
    expect(shiftFormula('=SUM(2:3)', 'row', 1, 2)).toBe('=SUM(4:5)');
    expect(shiftFormula('=SUM(A2:A)', 'row', 1, 1)).toBe('=SUM(A3:A)');
  });

  it('moves them with their row or column', () => {
    expect(moveFormula('=SUM(A:A)', 'column', 1, 1, 3)).toBe('=SUM(B:B)');
    expect(moveFormula('=SUM(A:A)', 'row', 1, 1, 3)).toBe('=SUM(A:A)');
  });

  it('leaves them where they are when cells are cut', () => {
    const map = new Map([['A1', 'C1']]);
    expect(redirectFormula('=SUM(A:A)+A1', map)).toBe('=SUM(A:A)+C1');
  });
});
