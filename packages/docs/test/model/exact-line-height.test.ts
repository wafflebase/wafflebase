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

describe.each(['lineHeightPt', 'minLineHeightPt'] as const)('%s', (field) => {
  it('survives the Tree attribute codec, and a cleared one reads as absent', () => {
    expect(parseBlockStyleAttrs(serializeBlockStyleAttrs({ [field]: 35.2 }))[field]).toBe(35.2);
    expect(parseBlockStyleAttrs(serializeBlockStyleAttrs({ [field]: 0 }))).not.toHaveProperty(field);
  });

  it('is cleared by choosing a line-spacing multiple, and only then', () => {
    const { doc, id } = docWith({ [field]: 35 });
    doc.applyBlockStyle(id, { alignment: 'center' });
    expect(doc.getBlock(id).style[field]).toBe(35);
    doc.applyBlockStyle(id, { lineHeight: 2 });
    expect(doc.getBlock(id).style).toMatchObject({ lineHeight: 2, [field]: 0 });
  });

  it('is cleared by applying a paragraph style', () => {
    const { doc, id } = docWith({ [field]: 35 });
    doc.setBlockType(id, 'heading', { headingLevel: 1 });
    expect(doc.getBlock(id).style[field]).toBe(0);
  });

  it('is not added to a paragraph that never had one', () => {
    const { doc, id } = docWith({});
    doc.applyBlockStyle(id, { lineHeight: 2 });
    expect(doc.getBlock(id).style).not.toHaveProperty(field);
  });

  it('is banded on read from plain JSON', () => {
    const blocks = [1e9, -1, Infinity, 20].map((pitch) => {
      const b = createEmptyBlock();
      b.style[field] = pitch;
      return b;
    });
    expect(bandBlockNumerics(blocks).map((b) => b.style[field]))
      .toEqual([MAX_LINE_HEIGHT_PT, undefined, undefined, 20]);
  });
});
