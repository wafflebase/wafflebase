import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_BLOCK_STYLE, type Block, type Document, type InlineStyle } from '@wafflebase/docs';
import { exportHwpx } from '../src/docs/hwpx-export.js';
import { importHwp, isHwpInput } from '../src/docs/hwp-import.js';
import { createProgram } from '../src/commands/root.js';
import { registerDocsCommand } from '../src/commands/docs.js';

const getDocContent = vi.hoisted(() => vi.fn());
vi.mock('../src/client/http-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/client/http-client.js')>()),
  HttpClient: class {
    getDocContent = getDocContent;
  },
}));

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function paragraph(id: string, text: string, style: InlineStyle = {}): Block {
  return { id, type: 'paragraph', inlines: [{ text, style }], style: { ...DEFAULT_BLOCK_STYLE } };
}

describe('exportHwpx', () => {
  it('writes a file `docs import` reads back, in plain Node', async () => {
    const doc: Document = {
      blocks: [
        paragraph('p1', '안녕하세요', { bold: true }),
        paragraph('p2', '\uFFFC', { image: { src: '/images/a', width: 10, height: 20 } }),
      ],
    };
    const { bytes, notices } = await exportHwpx(doc, { imageFetcher: async () => new Blob([PNG]) });
    expect(notices).toEqual([]);
    expect(isHwpInput(bytes, '-')).toBe(true);
    const { document, format } = await importHwp(bytes);
    expect(format).toBe('hwpx');
    expect(document.blocks[0].inlines[0]).toMatchObject({ text: '안녕하세요', style: { bold: true } });
    expect(document.blocks[1].inlines[0].style.image).toMatchObject({ width: 10, height: 20 });
  });

  it('counts what it leaves out', async () => {
    const { notices, summary } = await exportHwpx({ blocks: [paragraph('p', 'x', { href: 'file:///etc/hosts' })] });
    expect(notices).toEqual([{ kind: 'linksDropped', count: 1 }]);
    expect(summary).toBe('Exported with 1 link(s) reduced to text.');
  });
});

describe('docs export <id> file.hwpx', () => {
  let dir: string;
  const stderr: string[] = [];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'wfb-hwpx-'));
    stderr.length = 0;
    vi.spyOn(console, 'error').mockImplementation((line) => { stderr.push(String(line)); });
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
    process.exitCode = undefined;
  });

  const run = (...argv: string[]) => {
    const program = createProgram();
    registerDocsCommand(program);
    return program.parseAsync(
      ['--server', 'https://api.example.test', '--workspace', 'ws-1', '--api-key', 'wfb_test', 'docs', 'export', ...argv],
      { from: 'user' },
    );
  };

  it('takes the format from the extension and prints the notices', async () => {
    getDocContent.mockResolvedValue({ ok: true, status: 200, data: { blocks: [paragraph('p', 'x', { href: 'file:///etc/hosts' })] } });
    const file = join(dir, 'out.hwpx');
    await run('d1', file, '--pages', '1');
    expect(process.exitCode).toBeUndefined();
    expect(isHwpInput(new Uint8Array(readFileSync(file)), '-')).toBe(true);
    expect(stderr).toContain('HWPX has no page concept — exporting full document, --pages ignored.');
    expect(stderr).toContain('Exported with 1 link(s) reduced to text.');
  });

  it('takes --format hwpx over the extension', async () => {
    getDocContent.mockResolvedValue({ ok: true, status: 200, data: { blocks: [paragraph('p', 'x')] } });
    const file = join(dir, 'out.bin');
    await run('d1', file, '--format', 'hwpx');
    expect(isHwpInput(new Uint8Array(readFileSync(file)), '-')).toBe(true);
  });
});
