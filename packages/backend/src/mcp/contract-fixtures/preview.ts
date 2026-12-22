import type { ContractCase } from './types';

/** Fixtures for tools-v1-contract.spec.ts, keyed by tool name. */
export const FIXTURES: Record<string, ContractCase[]> = {
  render_preview: [
    { args: { slide: '2' }, docType: 'slides' },
    {
      args: { region: { x: 0, y: 0, width: 800, height: 600 } },
      docType: 'board',
    },
    { args: { page: 1, width: 800 }, docType: 'doc' },
  ],
  docs_lint: [{ docType: 'doc' }, { args: { rules: ['bullet-wall'] } }],
};
