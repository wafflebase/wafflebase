/**
 * Contract-spec fixture: args (and the document type its fake answers) for
 * one call of a tool. `noCalls` marks a tool that must make no /api/v1 call
 * at all (static output, like `guide`).
 */
export type ContractCase = {
  args?: Record<string, unknown>;
  docType?: string;
  noCalls?: boolean;
};
