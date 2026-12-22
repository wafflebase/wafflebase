import type { ContractCase } from './types';

/** Fixtures for tools-v1-contract.spec.ts, keyed by tool name. */
export const FIXTURES: Record<string, ContractCase[]> = {
  slides_build: [
    { args: {} },
    {
      args: {
        slide_id: 's1',
        layout: 'image-text',
        title: 'Team',
        image: { image_id: 'abc.png' },
        elements: [
          { type: 'table', x: 0, y: 0, width: 600, rows: [['a', 'b']] },
          { type: 'text', x: 0, y: 0, width: 100, height: 40, text: 'x' },
        ],
      },
    },
  ],
  slides_add_table: [{ args: { rows: [['Plan', 'Price']], x: 0, y: 0 } }],
  slides_set_background: [{ args: { color: '#FFFFFF' } }],
  slides_set_theme: [{ args: { theme_id: 'swiss' } }],
  slides_set_text: [{ args: { format: 'markdown' } }],
};
