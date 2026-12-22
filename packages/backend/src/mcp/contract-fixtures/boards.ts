import type { ContractCase } from './types';

/** Fixtures for tools-v1-contract.spec.ts, keyed by tool name. */
export const FIXTURES: Record<string, ContractCase[]> = {
  board_add_sections: [
    {
      args: {
        sections: [{ title: 'Now', x: 0, y: 0, width: 600, height: 400 }],
      },
    },
    {
      args: {
        sections: [{ title: 'Ideas', element_ids: ['a'], layout: 'grid' }],
      },
    },
  ],
  board_add_text: [
    {
      args: {
        texts: [{ text: 'Title', x: 0, y: 0, font_size: 48, bold: true }],
      },
    },
  ],
  board_add_shapes: [
    { args: { shapes: [{ kind: 'diamond', text: 'Ship?', color: 'yellow' }] } },
  ],
  board_add_connectors: [
    { args: { connectors: [{ from: 'a', to: 'b', label: 'yes' }] } },
  ],
  board_update_elements: [
    {
      args: {
        updates: [{ id: 'a', x: 10, y: 20, text: 'Moved', color: 'green' }],
      },
    },
  ],
  board_delete_elements: [{ args: { ids: ['a', 'b'] } }],
};
