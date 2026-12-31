import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The Hangul path of `docs import`. The importer itself is stubbed: its
 * parsing is covered in `packages/docs`; these cases pin what the CLI adds —
 * routing by bytes, the `INVALID_HWP` / `ENCRYPTED_HWP` envelopes, and the
 * notices on stderr and in the stdout JSON.
 */
const hwp = vi.hoisted(() => ({
  import: vi.fn(),
  /** Thrown by the stub when set, outside the spy so it records no rejection. */
  fail: undefined as unknown,
}));

vi.mock('@wafflebase/docs/hwp', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@wafflebase/docs/hwp')>();
  return {
    ...actual,
    HwpImporter: {
      import: async (...args: unknown[]) => {
        if (hwp.fail) throw hwp.fail;
        return hwp.import(...args);
      },
    },
  };
});

import { HwpImportError } from '@wafflebase/docs/hwp';
import {
  importHwp,
  InvalidHwpError,
  isHwpInput,
} from '../src/docs/hwp-import.js';
import {
  runDocsImport,
  type ImportClient,
  type ImportIO,
} from '../src/docs/import.js';

const CFB = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
const HWP3 = new TextEncoder().encode('HWP Document File V3.00 \x1a\x01\x02');

/** A zip local-file header whose first entry is named `name`. */
function zipWithFirstEntry(name: string): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  const buf = new Uint8Array(30 + nameBytes.length + 8);
  buf.set([0x50, 0x4b, 0x03, 0x04]);
  buf[26] = nameBytes.length & 0xff;
  buf[27] = nameBytes.length >> 8;
  buf.set(nameBytes, 30);
  return buf;
}

function fakeReport(notices: Array<{ kind: string; count: number }>) {
  return { notices: () => notices, hasNotices: () => notices.length > 0 };
}

describe('isHwpInput', () => {
  it('routes CFB and HWP 3 bytes to the Hangul importer whatever the name', () => {
    expect(isHwpInput(CFB, 'renamed.docx')).toBe(true);
    expect(isHwpInput(CFB, '-')).toBe(true);
    expect(isHwpInput(HWP3, 'old.bin')).toBe(true);
  });

  it('tells an HWPX zip from a DOCX zip by its first entry', () => {
    expect(isHwpInput(zipWithFirstEntry('mimetype'), '-')).toBe(true);
    expect(isHwpInput(zipWithFirstEntry('[Content_Types].xml'), '-')).toBe(false);
    expect(isHwpInput(zipWithFirstEntry('[Content_Types].xml'), 'a.docx')).toBe(false);
  });

  it('falls back to the extension for ambiguous or unknown bytes', () => {
    expect(isHwpInput(zipWithFirstEntry('Contents/x.xml'), 'a.HWPX')).toBe(true);
    expect(isHwpInput(new Uint8Array([1, 2, 3]), 'broken.hwp')).toBe(true);
    expect(isHwpInput(new Uint8Array([1, 2, 3]), 'broken.docx')).toBe(false);
  });
});

describe('importHwp', () => {
  beforeEach(() => {
    hwp.import.mockReset();
    hwp.fail = undefined;
  });

  it('passes an inline data-URL uploader, and a converter that leaves out what is no simple drawing', async () => {
    hwp.import.mockResolvedValue({
      document: { blocks: [] },
      report: fakeReport([{ kind: 'equations', count: 2 }]),
      format: 'hwp5',
    });
    const result = await importHwp(CFB);
    expect(result).toEqual({
      document: { blocks: [] },
      format: 'hwp5',
      notices: [{ kind: 'equations', count: 2 }],
    });
    const options = hwp.import.mock.calls[0][1];
    expect(typeof options.imageUploader).toBe('function');
    expect(await options.convertImage(new Uint8Array(40), 'image/bmp')).toBeUndefined();
    expect(await options.convertImage(new Uint8Array(40), 'image/emf')).toBeUndefined();
  });

  it('maps an encrypted file to ENCRYPTED_HWP', async () => {
    hwp.fail = new HwpImportError('encrypted', 'locked');
    const err = await importHwp(CFB).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InvalidHwpError);
    expect((err as InvalidHwpError).code).toBe('ENCRYPTED_HWP');
  });

  it('maps every other failure to INVALID_HWP', async () => {
    hwp.fail = new HwpImportError('limit', 'too big');
    await expect(importHwp(CFB)).rejects.toMatchObject({
      code: 'INVALID_HWP',
      message: 'too big',
    });
    hwp.fail = new TypeError('parser bug');
    await expect(importHwp(CFB)).rejects.toMatchObject({ code: 'INVALID_HWP' });
  });
});

function capture(bytes: Uint8Array) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const io: ImportIO = {
    stdout: (l) => stdout.push(l),
    stderr: (l) => stderr.push(l),
    readBytes: async () => bytes,
    confirm: async () => false,
    isTTY: false,
  };
  const puts: string[] = [];
  const client: ImportClient = {
    createDocument: async (title) => ({ ok: true, status: 200, data: { id: 'new', title } }),
    putDocContent: async (id) => {
      puts.push(id);
      return { ok: true, status: 200, data: {} };
    },
  };
  return { io, client, stdout, stderr, puts };
}

describe('runDocsImport (Hangul)', () => {
  beforeEach(() => {
    hwp.import.mockReset();
    hwp.fail = undefined;
  });

  it('creates the document and reports format + notices', async () => {
    hwp.import.mockResolvedValue({
      document: { blocks: [] },
      report: fakeReport([
        { kind: 'equations', count: 2 },
        { kind: 'shapes', count: 1 },
      ]),
      format: 'hwp5',
    });
    const cap = capture(CFB);
    const result = await runDocsImport({ file: '보고서.hwp' }, cap.client, cap.io);

    expect(result.exitCode).toBe(0);
    expect(cap.puts).toEqual(['new']);
    expect(JSON.parse(cap.stdout.join(''))).toEqual({
      id: 'new',
      title: '보고서',
      format: 'hwp5',
      notices: [
        { kind: 'equations', count: 2 },
        { kind: 'shapes', count: 1 },
      ],
    });
    expect(cap.stderr).toEqual(['Imported hwp5 with notices: equations=2, shapes=1']);
  });

  it('keeps stderr silent for a clean import and under --quiet', async () => {
    hwp.import.mockResolvedValue({
      document: { blocks: [] },
      report: fakeReport([]),
      format: 'hwpx',
    });
    const clean = capture(zipWithFirstEntry('mimetype'));
    await runDocsImport({ file: '-' }, clean.client, clean.io);
    expect(clean.stderr).toEqual([]);
    expect(JSON.parse(clean.stdout.join(''))).toMatchObject({ format: 'hwpx', notices: [] });

    hwp.import.mockResolvedValue({
      document: { blocks: [] },
      report: fakeReport([{ kind: 'charts', count: 1 }]),
      format: 'hwpx',
    });
    const quiet = capture(zipWithFirstEntry('mimetype'));
    await runDocsImport({ file: 'a.hwpx', quiet: true }, quiet.client, quiet.io);
    expect(quiet.stderr).toEqual([]);
  });

  it('includes format + notices on --replace', async () => {
    hwp.import.mockResolvedValue({
      document: { blocks: [] },
      report: fakeReport([]),
      format: 'hwp3',
    });
    const cap = capture(HWP3);
    const result = await runDocsImport(
      { file: 'old.hwp', replace: 'doc-1', yes: true },
      cap.client,
      cap.io,
    );
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(cap.stdout.join(''))).toEqual({
      id: 'doc-1',
      replaced: true,
      format: 'hwp3',
      notices: [],
    });
  });

  it.each([
    ['encrypted', 'ENCRYPTED_HWP'],
    ['invalid', 'INVALID_HWP'],
  ] as const)('exits 1 with %s → %s and sends nothing', async (code, envelope) => {
    hwp.fail = new HwpImportError(code, 'nope');
    const cap = capture(CFB);
    const result = await runDocsImport({ file: 'x.hwp' }, cap.client, cap.io);
    expect(result.exitCode).toBe(1);
    expect(cap.puts).toEqual([]);
    expect(JSON.parse(cap.stderr[0]).error.code).toBe(envelope);
  });
});
