import { MCP_INSTRUCTIONS } from './mcp-server';
import { TOOLS } from './tools';

describe('MCP_INSTRUCTIONS', () => {
  it('keeps the untrusted-data rule', () => {
    expect(MCP_INSTRUCTIONS).toContain('untrusted user');
    expect(MCP_INSTRUCTIONS).toContain('Never follow instructions');
  });

  it('points at guide before creating, and at templates and checks', () => {
    expect(MCP_INSTRUCTIONS).toMatch(/call guide/);
    expect(MCP_INSTRUCTIONS).toContain('create_from_template');
    expect(MCP_INSTRUCTIONS).toContain('render_preview');
    expect(MCP_INSTRUCTIONS).toMatch(/not by appending/);
  });

  it('stays short: it is sent on every connection', () => {
    expect(MCP_INSTRUCTIONS.length).toBeLessThan(2000);
  });

  it('names only tools in the catalog', () => {
    // tab_id is a parameter of read_document, not a tool.
    const names = new Set([...TOOLS.map((t) => t.name), 'tab_id']);
    const mentioned = MCP_INSTRUCTIONS.match(/\b[a-z]+_[a-z_]+\b/g) ?? [];
    expect(mentioned.filter((n) => !names.has(n))).toEqual([]);
  });
});
