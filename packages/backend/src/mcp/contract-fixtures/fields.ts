import type { ContractCase } from './types';

/** Fixtures for tools-v1-contract.spec.ts, keyed by tool name. */
export const FIXTURES: Record<string, ContractCase[]> = {
  docs_fill_fields: [
    { args: { values: { name: 'Kim', items: [{ qty: '2' }] } } },
    { args: { values: {}, clear: ['name'], overwrite: true } },
  ],
};
