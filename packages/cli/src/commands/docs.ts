import { Command } from 'commander';
import { extname } from 'node:path';
import { getGlobalOpts, getClient, getConfig } from './root.js';
import {
  commandPath,
  InvalidFormatError,
  output,
  outputError,
  parseOutputFormat,
  forwardUpstreamError,
} from '../output/formatter.js';
import { printDryRun } from '../client/dry-run.js';
import { authorizationHeader } from '../client/http-client.js';
import { seg } from '../client/url.js';
import { parseContentFormat, runDocsContent } from '../docs/content.js';
import { exportPdf } from '../docs/pdf-export.js';
import { exportDocx } from '../docs/docx-export.js';
import { exportHwpx } from '../docs/hwpx-export.js';
import { createImageFetcher } from '../docs/image-fetcher.js';
import { parsePageRange } from '../docs/page-range.js';
import { writeBinary } from '../output/binary.js';
import { runDocsImport } from '../docs/import.js';
import { registerDocsSetContentCommand } from './content-write.js';

type DocType = 'doc' | 'sheet';

function parseType(value: string | undefined): DocType | undefined {
  if (value === undefined) return undefined;
  if (value !== 'doc' && value !== 'sheet') {
    throw new Error(`Invalid --type "${value}". Use "doc" or "sheet".`);
  }
  return value;
}

interface ContentOpts {
  pages?: string;
  includeHeaderFooter: boolean;
  inlineImages: boolean;
  out?: string;
  force: boolean;
}

const VALID_EXPORT_FORMATS = ['pdf', 'docx', 'hwpx'] as const;
type ExportFormat = (typeof VALID_EXPORT_FORMATS)[number];

function detectExportFormat(file: string, formatFlag?: string): ExportFormat {
  if (formatFlag) {
    if (!VALID_EXPORT_FORMATS.includes(formatFlag as ExportFormat)) {
      throw new InvalidFormatError(formatFlag, VALID_EXPORT_FORMATS);
    }
    return formatFlag as ExportFormat;
  }
  const ext = extname(file).toLowerCase();
  if (ext === '.pdf') return 'pdf';
  if (ext === '.docx') return 'docx';
  if (ext === '.hwpx') return 'hwpx';
  throw new Error(
    `Cannot infer format from "${file}". Pass --format pdf|docx|hwpx, or use a .pdf/.docx/.hwpx extension.`,
  );
}

interface ExportOpts {
  pages?: string;
  includeHeaderFooter: boolean;
  force: boolean;
}

export function registerDocsCommand(program: Command) {
  const doc = program
    .command('docs')
    .alias('doc')
    .alias('document')
    .alias('documents')
    .description('Manage documents');

  doc
    .command('list')
    .description('List documents in workspace')
    .option('--type <type>', 'Filter by document type (doc|sheet)')
    .action(async function (this: Command) {
      const opts = getGlobalOpts(this);
      const { type: typeStr } = this.opts<{ type?: string }>();
      try {
        const fmt = parseOutputFormat(opts.format);
        // Parsed BEFORE the dry-run branch: `--dry-run` validates inputs, so
        // a bad `--type` must still be an error rather than a preview.
        const filterType = parseType(typeStr);

        if (opts.dryRun) {
          // `--type` filters the response client-side, so it leaves no trace
          // on the request the server would see.
          printDryRun(getConfig(opts), 'GET', '/documents');
          return;
        }

        const res = await getClient(opts).listDocuments();
        if (!res.ok) return forwardUpstreamError(res, this);
        let data = res.data as unknown;
        if (filterType && Array.isArray(data)) {
          data = (data as Array<{ type?: string }>).filter(
            (d) => (d.type ?? 'sheet') === filterType,
          );
        }
        output(data, fmt);
      } catch (e) {
        outputError(e, this);
      }
    });

  doc
    .command('create <title>')
    .description('Create a new document')
    .option('--type <type>', 'Document type (doc|sheet)', 'sheet')
    .action(async function (this: Command, title: string) {
      const opts = getGlobalOpts(this);
      const { type: typeStr } = this.opts<{ type: string }>();
      try {
        const fmt = parseOutputFormat(opts.format);
        const type = parseType(typeStr) ?? 'sheet';
        if (opts.dryRun) {
          printDryRun(getConfig(opts), 'POST', '/documents', { title, type });
          return;
        }
        const res = await getClient(opts).createDocument(title, type);
        if (!res.ok) return forwardUpstreamError(res, this);
        output(res.data, fmt);
      } catch (e) {
        outputError(e, this);
      }
    });

  doc
    .command('get <doc-id>')
    .description('Show document metadata')
    .action(async function (this: Command, docId: string) {
      const opts = getGlobalOpts(this);
      if (opts.dryRun) {
        printDryRun(getConfig(opts), 'GET', `/documents/${seg(docId)}`);
        return;
      }
      try {
        const fmt = parseOutputFormat(opts.format);
        const res = await getClient(opts).getDocument(docId);
        if (!res.ok) return forwardUpstreamError(res, this);
        output(res.data, fmt);
      } catch (e) {
        outputError(e, this);
      }
    });

  doc
    .command('rename <doc-id> <title>')
    .description('Rename a document')
    .action(async function (this: Command, docId: string, title: string) {
      const opts = getGlobalOpts(this);
      if (opts.dryRun) {
        printDryRun(getConfig(opts), 'PATCH', `/documents/${seg(docId)}`, {
          title,
        });
        return;
      }
      try {
        const fmt = parseOutputFormat(opts.format);
        const res = await getClient(opts).updateDocument(docId, title);
        if (!res.ok) return forwardUpstreamError(res, this);
        output(res.data, fmt);
      } catch (e) {
        outputError(e, this);
      }
    });

  // `copy` and `move` are registered on `docs` rather than per type because
  // both act on the document row — they work on a deck, a note or a PDF just
  // as well as on a doc, and `docs` is this CLI's generic document namespace
  // (hence its `document` / `documents` aliases).
  doc
    .command('copy <doc-id>')
    .description('Duplicate a document as "<title> (copy)"')
    .action(async function (this: Command, docId: string) {
      const opts = getGlobalOpts(this);
      try {
        // Inside the try, ahead of `--format` narrowing: the preview path is
        // built from an id and `seg()` refuses a `.` / `..` one, so that
        // refusal reaches `outputError` as the error envelope.
        if (opts.dryRun) {
          printDryRun(getConfig(opts), 'POST', `/documents/${seg(docId)}/copy`);
          return;
        }
        const fmt = parseOutputFormat(opts.format);
        const res = await getClient(opts).copyDocument(docId);
        if (!res.ok) return forwardUpstreamError(res, this);
        output(res.data, fmt);
      } catch (e) {
        outputError(e, this);
      }
    });

  doc
    .command('move <doc-id> [folder-id]')
    .description('File a document under a folder (omit the folder for root)')
    .action(async function (this: Command, docId: string, folderId?: string) {
      const opts = getGlobalOpts(this);
      try {
        // `null`, not `undefined`: the backend reads an absent `folderId` as
        // "leave it where it is", so the move to the root is an explicit null.
        const target = folderId ?? null;
        if (opts.dryRun) {
          printDryRun(getConfig(opts), 'PATCH', `/documents/${seg(docId)}`, {
            folderId: target,
          });
          return;
        }
        const fmt = parseOutputFormat(opts.format);
        const res = await getClient(opts).moveDocument(docId, target);
        if (!res.ok) return forwardUpstreamError(res, this);
        output(res.data, fmt);
      } catch (e) {
        outputError(e, this);
      }
    });

  doc
    .command('delete <doc-id>')
    .description('Move a document to the trash')
    .action(async function (this: Command, docId: string) {
      const opts = getGlobalOpts(this);
      if (opts.dryRun) {
        printDryRun(getConfig(opts), 'DELETE', `/documents/${seg(docId)}`);
        return;
      }
      try {
        const fmt = parseOutputFormat(opts.format);
        const res = await getClient(opts).deleteDocument(docId);
        if (!res.ok) return forwardUpstreamError(res, this);
        output(res.data, fmt);
      } catch (e) {
        outputError(e, this);
      }
    });

  doc
    .command('content <doc-id>')
    .description('Read document content as JSON, Markdown, or plain text')
    // NOTE: `--format` is intentionally not redeclared here. The global
    // `--format` option (declared in `createProgram`) catches the user's
    // value because commander resolves duplicate-named flags through the
    // earliest parent that owns them. Reading via `opts.format` (the
    // merged form) keeps a single source of truth and lets
    // `parseContentFormat` validate that the value is one of json|md|text.
    .option('--pages <range>', 'Page range to include (e.g. 1-3,5)')
    .option('--include-header-footer', 'Include header/footer (md/text)', false)
    .option('--inline-images', 'Inline data: image URLs (md only)', false)
    .option('--out <file>', 'Output file (- for stdout)')
    .option('--force', 'Overwrite existing output file', false)
    .action(async function (this: Command, docId: string) {
      const opts = getGlobalOpts(this);
      const local = this.opts<ContentOpts>();
      try {
        const format = parseContentFormat(opts.format);

        if (opts.dryRun) {
          printDryRun(
            getConfig(opts),
            'GET',
            `/documents/${seg(docId)}/content`,
          );
          return;
        }

        const res = await getClient(opts).getDocContent(docId);
        // Surfaces a backend-shaped error (e.g., TYPE_MISMATCH) verbatim so
        // agents reading stderr can act on its `code`; anything else throws
        // and comes back out through `outputError`.
        if (!res.ok) return forwardUpstreamError(res, this);

        runDocsContent({
          doc: res.data,
          format,
          pages: local.pages,
          includeHeaderFooter: local.includeHeaderFooter,
          inlineImages: local.inlineImages,
          out: local.out,
          force: local.force,
          quiet: opts.quiet,
        });
      } catch (e) {
        outputError(e, this);
      }
    });

  doc
    .command('export <doc-id> <file>')
    .description('Export a document to PDF, DOCX or HWPX (Hangul)')
    // NOTE: `--format` reuses the global option for the same reason
    // documented on `docs content` above; we route through `opts.format`
    // and use commander's `getOptionValueSourceWithGlobals` to tell a
    // user-supplied value from the implicit default. That keeps an
    // explicit `--format json` from silently falling through to the
    // extension — it now surfaces as the documented "invalid format"
    // error.
    .option('--pages <range>', 'Page range to export (PDF only)')
    .option('--include-header-footer', 'Include header/footer regions', true)
    .option('--force', 'Overwrite existing output file', false)
    .action(async function (this: Command, docId: string, file: string) {
      const opts = getGlobalOpts(this);
      const local = this.opts<ExportOpts>();
      try {
        // `'cli'` source means the user typed the flag (or its alias)
        // on the command line; anything else (`'default'`, `'env'`,
        // `'config'`) is treated as "no override intended" so the
        // file extension wins.
        const formatSource = this.getOptionValueSourceWithGlobals('format');
        const formatOverride = formatSource === 'cli' ? opts.format : undefined;
        const format = detectExportFormat(file, formatOverride);

        if (opts.dryRun) {
          printDryRun(
            getConfig(opts),
            'GET',
            `/documents/${seg(docId)}/content`,
          );
          return;
        }

        const res = await getClient(opts).getDocContent(docId);
        if (!res.ok) return forwardUpstreamError(res, this);
        const fetchedDoc = res.data;

        // Image inlines reference URLs that the exporters
        // can't resolve on their own. The fetcher walks each unique
        // `src`, gates it (document content is attacker-influenced, so
        // internal addresses are refused — see `image-fetcher.ts`), GETs
        // it, and hands back a Blob. Relative URLs (`/images/<id>`)
        // resolve against the configured server base so the same doc
        // round-trips between the editor (browser-relative) and the CLI.
        // The CLI's own credential rides along for images on the configured
        // server: an image inserted through a share link is stored
        // workspace-scoped behind the auth-gated
        // `GET /api/v1/workspaces/:wid/images/:id`, and without it those
        // images 401 and are dropped from the export.
        const imageFetcher = createImageFetcher({
          serverBase: getConfig(opts).server,
          authorization: authorizationHeader(getConfig(opts)),
        });

        let bytes: Uint8Array;
        if (format === 'pdf') {
          // Pagination uses the FontkitMeasurer's coarse Latin estimate
          // when no Korean fonts are needed; we still pre-page to know
          // the document's page count for `parsePageRange`. PdfExporter
          // does the authoritative paint-time pagination internally.
          let pageRange = undefined;
          if (local.pages) {
            // Resolve pages against the rendered PDF's page count
            // (rather than running our own paginator twice). We render
            // the full PDF first, then strip non-selected pages —
            // see `extractPages` in pdf-export.ts.
            const fullPdf = await exportPdf(fetchedDoc, {
              includeHeaderFooter: local.includeHeaderFooter,
              imageFetcher,
            });
            const total = await pdfPageCount(fullPdf);
            pageRange = parsePageRange(local.pages, total);
            if (!opts.quiet) {
              for (const w of pageRange.warnings) console.error(w);
            }
            bytes = await exportPdf(fetchedDoc, {
              includeHeaderFooter: local.includeHeaderFooter,
              pages: pageRange,
              imageFetcher,
            });
          } else {
            bytes = await exportPdf(fetchedDoc, {
              includeHeaderFooter: local.includeHeaderFooter,
              imageFetcher,
            });
          }
        } else {
          if (local.pages && !opts.quiet) {
            console.error(
              `${format.toUpperCase()} has no page concept — exporting full document, --pages ignored.`,
            );
          }
          if (format === 'hwpx') {
            const hwpx = await exportHwpx(fetchedDoc, { imageFetcher });
            bytes = hwpx.bytes;
            if (hwpx.notices.length > 0 && !opts.quiet) console.error(hwpx.summary);
          } else {
            bytes = await exportDocx(fetchedDoc, {
              includeHeaderFooter: local.includeHeaderFooter,
              imageFetcher,
            });
          }
        }

        writeBinary(bytes, file, { force: local.force, quiet: opts.quiet });
      } catch (e) {
        outputError(e, this);
      }
    });

  registerDocsImportCommand(doc);
  registerDocsSetContentCommand(doc);
}

async function pdfPageCount(bytes: Uint8Array): Promise<number> {
  const { PDFDocument } = await import('pdf-lib');
  const pdf = await PDFDocument.load(bytes);
  return pdf.getPageCount();
}

interface ImportOpts {
  title?: string;
  replace?: string;
  yes: boolean;
}

export function registerDocsImportCommand(doc: Command) {
  doc
    .command('import <file>')
    .description(
      'Import a .docx, .hwp or .hwpx file as a new (or replacement) document',
    )
    .option('--title <title>', 'Document title (default: file basename)')
    .option('--replace <doc-id>', 'Replace content of an existing document')
    .option('--yes', 'Skip --replace confirmation prompt', false)
    .action(async function (this: Command, file: string) {
      const opts = getGlobalOpts(this);
      const local = this.opts<ImportOpts>();
      try {
        const result = await runDocsImport(
          {
            file,
            title: local.title,
            replace: local.replace,
            yes: local.yes,
            quiet: opts.quiet,
            dryRun: opts.dryRun,
            command: commandPath(this),
          },
          getClient(opts),
        );
        if (result.exitCode !== 0) process.exitCode = result.exitCode;
      } catch (e) {
        outputError(e, this);
      }
    });
}
