import type { ContractCase } from './types';

/** Fixtures for tools-v1-contract.spec.ts, keyed by tool name. */
export const FIXTURES: Record<string, ContractCase[]> = {
  // `guide` serves static text: it must make no /api/v1 call.
  guide: [{ noCalls: true }],
};
