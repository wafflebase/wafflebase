import { describe, expect, it } from 'vitest';
import { collectFontUsage } from '../../src/model/font-usage';
import type { SlidesDocument } from '../../src/model/presentation';

const inline = (text: string, style: object) => ({ text, style });
const deck = (elements: unknown[]) =>
  ({ meta: {}, themes: [], masters: [], layouts: [], guides: [],
     slides: [{ id: 's', layoutId: 'blank', background: {}, notes: [], elements }] }) as unknown as SlidesDocument;

describe('collectFontUsage', () => {
  it('groups characters by family, weight and style, through groups and labels', () => {
    const text = {
      type: 'text',
      data: { blocks: [{ type: 'paragraph', inlines: [
        inline('aab', { fontFamily: 'X' }),
        inline('b한', { fontFamily: 'X', bold: true }),
        inline('c', {}),
      ] }] },
    };
    const connector = {
      type: 'connector',
      label: { blocks: [{ type: 'paragraph', inlines: [inline('z', { fontFamily: 'X' })] }] },
    };
    const usage = collectFontUsage(deck([{ type: 'group', data: { children: [text] } }, connector]));
    expect(usage).toEqual([
      { family: 'X', bold: false, italic: false, text: 'abz' },
      { family: 'X', bold: true, italic: false, text: 'b한' },
      { bold: false, italic: false, text: 'c' },
    ]);
  });

  it('counts list markers in the marker font', () => {
    const usage = collectFontUsage(deck([{
      type: 'text',
      data: { blocks: [{ type: 'list-item', marker: { fontFamily: 'M' }, inlines: [inline('q', { fontFamily: 'X' })] }] },
    }]));
    expect(usage.find((u) => u.family === 'M')?.text).toContain('•');
  });

  it('counts the capitals a caps run draws, not only the stored letters', () => {
    const usage = collectFontUsage(deck([{
      type: 'text',
      data: { blocks: [{ type: 'paragraph', inlines: [inline('ÿ', { fontFamily: 'X', caps: 'small' })] }] },
    }]));
    expect(usage[0].text).toContain('Ÿ');
  });
});
