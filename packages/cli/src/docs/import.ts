import { readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { createInterface } from 'node:readline';
import type { Document, ImageUploader } from '@wafflebase/docs';
import type { HwpFormat, HwpNotice } from '@wafflebase/docs/hwp';
import { errorEnvelope, upstreamErrorJson } from '../output/formatter.js';
import { seg } from '../client/url.js';
import { importDocx, InvalidDocxError } from './docx-import.js';
import { importHwp, InvalidHwpError, isHwpInput } from './hwp-import.js';
import { EXIT_SYSTEM_ERROR, exitCodeForStatus } from '../errors.js';

/**
 * Minimal HTTP surface `runDocsImport` needs from the CLI's
 * `HttpClient`. Spelled out so tests can pass a stub without depending
 * on the full client.
 */
export interface ImportClient {
  createDocument: (
    title: string,
    type?: 'doc' | 'sheet',
  ) => Promise<{ ok: boolean; status: number; data: unknown }>;
  putDocContent: (
    docId: string,
    doc: Document,
  ) => Promise<{ ok: boolean; status: number; data: unknown }>;
}

export interface ImportIO {
  /** Final structured payload — written to stdout as JSON. */
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  /**
   * Read the source bytes (.docx / .hwp / .hwpx) for `path`. `'-'` reads from stdin.
   *
   * Split out so tests can inject in-memory buffers without juggling
   * tmp files; the default reads `process.stdin` (or the file
   * synchronously) at the action site.
   */
  readBytes: (path: string) => Promise<Uint8Array>;
  /**
   * Prompt the user for a yes/no answer when running interactively.
   * Returns `true` for affirmative responses (case-insensitive `y` /
   * `yes`); anything else (including end-of-stream) → `false`.
   */
  confirm: (prompt: string) => Promise<boolean>;
  /** Whether the current process is interactive (a TTY on stdin).   *  Tests inject `false` to exercise the non-interactive branches. */
  isTTY: boolean;
}

export const defaultImportIO: ImportIO = {
  stdout: (line) => {
    process.stdout.write(line);
    if (!line.endsWith('\n')) process.stdout.write('\n');
  },
  stderr: (line) => {
    console.error(line);
  },
  readBytes: async (path) => {
    if (path === '-') {
      return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        process.stdin.on('data', (c: Buffer) => chunks.push(c));
        process.stdin.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))));
        process.stdin.on('error', reject);
      });
    }
    return new Uint8Array(readFileSync(path));
  },
  confirm: (prompt) => {
    return new Promise((resolve) => {
      const rl = createInterface({ input: process.stdin, output: process.stderr });
      rl.question(prompt, (answer) => {
        rl.close();
        const a = answer.trim().toLowerCase();
        resolve(a === 'y' || a === 'yes');
      });
    });
  },
  isTTY: process.stdin.isTTY ?? false,
};

export interface RunImportArgs {
  /** Source path. `'-'` reads from stdin. */
  file: string;
  /** Override the doc title. Falls back to the file basename. */
  title?: string;
  /** Existing document ID to overwrite. Pairs with `--yes`. */
  replace?: string;
  /** Skip the interactive `--replace` confirmation. */
  yes?: boolean;
  /** Override the default base64 image uploader. Tests pass a no-op. */
  imageUploader?: ImageUploader;
  /** Suppress informational stderr output (errors still reported). */
  quiet?: boolean;
  /** Print the request that *would* fire instead of issuing it. */
  dryRun?: boolean;
  /**
   * Dotted name of the command driving this run (`docs.import`), stamped
   * into every error envelope so an agent running several calls can tell
   * which one failed. The action passes `commandPath(this)`; omitted in
   * unit tests, where the envelope simply carries no `command`.
   */
  command?: string;
}

export interface RunImportResult {
  /** Process exit code. The action sets `process.exitCode` accordingly. */
  exitCode: number;
}

/**
 * Pure orchestration for `docs import`. Reads the source `.docx`,
 * `.hwp` or `.hwpx`, parses it into a `Document`, then either creates a new document
 * (default) or overwrites an existing one (`--replace`).
 *
 * Why split out from the command action: the action's layered handling
 * of stdin / TTY / interactive prompt is the easiest path to test
 * regressions in. Mocking `process.stdin` at the harness level is
 * fragile; passing in an `ImportIO` lets us drive every branch
 * deterministically.
 */
export async function runDocsImport(
  args: RunImportArgs,
  client: ImportClient,
  io: ImportIO = defaultImportIO,
): Promise<RunImportResult> {
  const {
    file,
    replace,
    yes = false,
    imageUploader,
    quiet = false,
    dryRun = false,
    command,
  } = args;

  const inferredTitle = args.title ?? defaultTitleFor(file);

  if (replace) {
    // `--replace` is destructive: confirm interactively unless `--yes`.
    // `--dry-run` prints the PUT instead of issuing it, so there is
    // nothing to confirm — skip the gate rather than fail a preview on a
    // non-TTY shell (issue #593).
    if (!yes && !dryRun) {
      if (!io.isTTY) {
        io.stderr(
          errorEnvelope(
            'CONFIRMATION_REQ',
            `Pass --yes to confirm replacing document "${replace}".`,
            command,
          ),
        );
        return { exitCode: 1 };
      }
      const ok = await io.confirm(
        `This will replace content of ${replace}. Continue? [y/N] `,
      );
      if (!ok) {
        if (!quiet) io.stderr('Aborted.');
        return { exitCode: 0 };
      }
    }
    const buf = await io.readBytes(file);
    const parsed = await safeImport(buf, file, imageUploader, io, quiet, command);
    if (parsed === null) return { exitCode: 1 };
    const { doc, result } = parsed;
    if (dryRun) {
      io.stdout(
        JSON.stringify(
          // `seg()` for the same reason `HttpClient` encodes it: the preview
          // has to be the path the live PUT would take.
          {
            method: 'PUT',
            path: `/documents/${seg(replace)}/content`,
            body: doc,
            ...result,
          },
          null,
          2,
        ),
      );
      return { exitCode: 0 };
    }
    const res = await client.putDocContent(replace, doc);
    if (!res.ok) {
      io.stderr(upstreamErrorJson(res, command));
      return { exitCode: exitCodeForStatus(res.status) };
    }
    io.stdout(JSON.stringify({ id: replace, replaced: true, ...result }, null, 2));
    return { exitCode: 0 };
  }

  // Default flow: POST + PUT.
  const buf = await io.readBytes(file);
  const parsedNew = await safeImport(buf, file, imageUploader, io, quiet, command);
  if (parsedNew === null) return { exitCode: 1 };
  const { doc, result } = parsedNew;
  if (dryRun) {
    io.stdout(
      JSON.stringify(
        {
          method: 'POST',
          path: '/documents',
          body: { title: inferredTitle, type: 'doc' },
          followUp: { method: 'PUT', path: '/documents/<new-id>/content' },
          ...result,
        },
        null,
        2,
      ),
    );
    return { exitCode: 0 };
  }

  const created = await client.createDocument(inferredTitle, 'doc');
  if (!created.ok) {
    io.stderr(upstreamErrorJson(created, command));
    return { exitCode: exitCodeForStatus(created.status) };
  }
  const newId = (created.data as { id?: string } | null)?.id;
  if (!newId) {
    io.stderr(
      errorEnvelope(
        'INVALID_RESPONSE',
        'Server did not return an id',
        command,
      ),
    );
    // A 2xx that omitted the id is the server contradicting itself —
    // nothing the caller can retype, so it exits with the system class
    // like every other server fault.
    return { exitCode: EXIT_SYSTEM_ERROR };
  }

  const put = await client.putDocContent(newId, doc);
  if (!put.ok) {
    io.stderr(upstreamErrorJson(put, command));
    return { exitCode: exitCodeForStatus(put.status) };
  }

  io.stdout(
    JSON.stringify({ id: newId, title: inferredTitle, ...result }, null, 2),
  );
  return { exitCode: 0 };
}

/** Strip the directory and extension to produce a default doc title. */
function defaultTitleFor(file: string): string {
  if (file === '-') return 'Untitled';
  return basename(file, extname(file)) || 'Untitled';
}

/**
 * Extra result fields in the stdout JSON: always for a Hangul import, for a
 * DOCX one only when something was left out.
 */
interface ImportResultFields {
  format: HwpFormat | 'docx';
  /** Lossy-conversion counters; empty for a clean import. */
  notices: HwpNotice[];
}

/**
 * Parse the source with the importer its bytes call for (see `isHwpInput`)
 * and turn `InvalidDocxError` / `InvalidHwpError` into a structured stderr
 * body + `null` return so callers can short-circuit with `exitCode: 1`
 * while keeping the rest of the error envelope (`HTTP_ERROR`,
 * `INVALID_RESPONSE`, etc.) consistent. Catching here keeps the contract
 * local to this file and matches every other failure path in
 * `runDocsImport`.
 *
 * A lossy import also lists its notices on stderr (unless `--quiet`)
 * so a human sees what was left behind; agents read the same counters from
 * the stdout JSON.
 */
async function safeImport(
  buf: Uint8Array,
  file: string,
  imageUploader: ImageUploader | undefined,
  io: ImportIO,
  quiet: boolean,
  command?: string,
): Promise<{ doc: Document; result?: ImportResultFields } | null> {
  try {
    if (isHwpInput(buf, file)) {
      const { document, format, notices } = await importHwp(buf, {
        imageUploader,
      });
      if (!quiet && notices.length > 0) {
        io.stderr(
          `Imported ${format} with notices: ${notices
            .map((n) => `${n.kind}=${n.count}`)
            .join(', ')}`,
        );
      }
      return { doc: document, result: { format, notices } };
    }
    let skipped = 0;
    const doc = await importDocx(buf, { imageUploader, onImageSkipped: () => skipped++ });
    if (skipped === 0) return { doc };
    if (!quiet) io.stderr(`Imported docx with notices: unsupportedImages=${skipped}`);
    return { doc, result: { format: 'docx', notices: [{ kind: 'unsupportedImages', count: skipped }] } };
  } catch (e) {
    if (e instanceof InvalidDocxError || e instanceof InvalidHwpError) {
      io.stderr(errorEnvelope(e.code, e.message, command));
      return null;
    }
    throw e;
  }
}
