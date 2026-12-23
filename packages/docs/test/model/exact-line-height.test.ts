import { describe, expect, it } from 'vitest';
import { Doc } from '../../src/model/document.js';
import { MemDocStore } from '../../src/store/memory.js';
import { createEmptyBlock, type Block } from '../../src/model/types.js';
import { parseBlockStyleAttrs, serializeBlockStyleAttrs } from '../../src/model/crdt-attrs.js';
import { bandBlockNumerics, MAX_LINE_HEIGHT_PT } from '../../src/model/numeric-attrs.js';

function docWith(style: Partial<Block['style']>): { doc: Doc; id: string } {
  const block = createEmptyBlock();
  block.style = { ...block.style, ...style };
  const store = new MemDocStore();
  store.setDocument({ blocks: [block] });
  return { doc: new Doc(store), id: block.id };
}

describe('lineHeightPt', () => {
  it('survives the Tree attribute codec, and a cleared one reads as absent', () => {
    expect(parseBlockStyleAttrs(serializeBlockStyleAttrs({ lineHeightPt: 35.2 })).lineHeightPt).toBe(35.2);
    expect(parseBlockStyleAttrs(serializeBlockStyleAttrs({ lineHeightPt: 0 }))).not.toHaveProperty('lineHeightPt');
  });

  it('is cleared by choosing a line-spacing multiple, and only then', () => {
    const { doc, id } = docWith({ lineHeightPt: 35 });
    doc.applyBlockStyle(id, { alignment: 'center' });
    expect(doc.getBlock(id).style.lineHeightPt).toBe(35);
    doc.applyBlockStyle(id, { lineHeight: 2 });
    expect(doc.getBlock(id).style).toMatchObject({ lineHeight: 2, lineHeightPt: 0 });
  });

  it('is not added to a paragraph that never had one', () => {
    const { doc, id } = docWith({});
    doc.applyBlockStyle(id, { lineHeight: 2 });
    expect(doc.getBlock(id).style).not.toHaveProperty('lineHeightPt');
  });

  it('is banded on read from plain JSON', () => {
    const blocks = [1e9, -1, Infinity, 20].map((lineHeightPt) => {
      const b = createEmptyBlock();
      b.style.lineHeightPt = lineHeightPt;
      return b;
    });
    expect(bandBlockNumerics(blocks).map((b) => b.style.lineHeightPt))
      .toEqual([MAX_LINE_HEIGHT_PT, undefined, undefined, 20]);
  });
});
