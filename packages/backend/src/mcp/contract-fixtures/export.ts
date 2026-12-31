import type { ContractCase } from './types';

/** Fixtures for tools-v1-contract.spec.ts, keyed by tool name. */
export const FIXTURES: Record<string, ContractCase[]> = {
  docs_export_pdf: [{ docType: 'doc' }],
};
