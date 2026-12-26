import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { Worksheet } from '@wafflebase/sheets';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { YorkieService } from '../../yorkie/yorkie.service';
import { DocumentService } from '../../document/document.service';
import {
  getWorksheetCell,
  getWorksheetEntries,
  initialSpreadsheetDocument,
  isSparseWorksheet,
  listAxis,
  parseColumnLabel,
  parseRef,
  sparseAxes,
  storedAxisOrder,
  updateWorksheetCell,
  writeWorksheetCell,
  type Ref,
} from '@wafflebase/sheets';
import { parseCellStyle } from '../../yorkie/cell-style';
import { assertAxisGrowth } from '../../yorkie/worksheet-structure';
import { assertSheetDocument, sheetRootForRead } from './sheet-document.util';
import { parseCellRef } from './cell-ref.util';
import { findWorksheet, worksheetOrThrow } from './worksheet-lookup.util';

@Controller(
  'api/v1/workspaces/:workspaceId/documents/:documentId/tabs/:tabId/cells',
)
@UseGuards(CombinedAuthGuard, WorkspaceScopeGuard, ApiKeyWriteScopeGuard)
export class ApiV1CellsController {
  constructor(
    private readonly yorkieService: YorkieService,
    private readonly documentService: DocumentService,
  ) {}

  /**
   * Reads and writes are both sheet-only, but they say so with different
   * nouns.
   *
   * The reason differs, so the wording does. A **write** would otherwise
   * create something: it passes `initialRoot`, which Yorkie applies to any
   * empty document, and `withDocument` defaults to the `sheet-` docKey prefix,
   * so a `doc` / `note` / blob id opened here is empty by construction —
   * without the guard the write seeded a spreadsheet root under `sheet-<id>`
   * and answered 200, leaving a phantom document beside the real one. A
   * **read** creates nothing; it attaches `readonly` with no seed, and used to
   * answer `404 Tab not found` because that empty document has no worksheet.
   * That was an error about the wrong noun — indistinguishable from a bad
   * `tabId` — so a caller retried tab ids for a document that was never a
   * sheet. Both are now the sibling families' `400`.
   *
   * `Cell writes` is kept verbatim: it is the wording shipped in #1019 and
   * documented in `packages/documentation/developers/api/sheets.md`.
   */
  private assertSheetWrite(documentId: string, workspaceId: string) {
    return assertSheetDocument(
      this.documentService,
      'Cell writes',
      documentId,
      workspaceId,
    );
  }

  private assertSheetRead(documentId: string, workspaceId: string) {
    return assertSheetDocument(
      this.documentService,
      'Cell reads',
      documentId,
      workspaceId,
    );
  }

  @Get()
  async getCells(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('tabId') tabId: string,
    @Query('range') range?: string,
  ) {
    await this.assertSheetRead(documentId, workspaceId);
    return this.yorkieService.withDocument(
      documentId,
      (doc) => {
        const worksheet = findWorksheet<Worksheet>(
          sheetRootForRead(doc.getRoot(), initialSpreadsheetDocument),
          tabId,
        );
        if (!worksheet) throw new NotFoundException('Tab not found');

        const cells = getWorksheetEntries(worksheet).map(([ref, cell]) => ({
          ref,
          value: cell?.v ?? null,
          formula: cell?.f ?? null,
          // Spread to a plain object: a Yorkie CRDT object serializes via
          // toJSON() to a JSON *string*, so returning `cell.s` directly would
          // double-encode the style. `CellStyle` is flat, so a shallow copy is
          // enough.
          style: cell?.s ? { ...cell.s } : null,
        }));

        if (!range) return cells;

        const inRange = rangeFilter(range);
        if (!inRange) return cells;
        return cells.filter((c) => inRange(c.ref));
      },
      { syncMode: 'readonly' },
    );
  }

  @Get(':sref')
  async getCell(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('tabId') tabId: string,
    @Param('sref') sref: string,
  ) {
    await this.assertSheetRead(documentId, workspaceId);
    const ref = parseCellRef(sref);
    return this.yorkieService.withDocument(
      documentId,
      (doc) => {
        const worksheet = findWorksheet<Worksheet>(
          sheetRootForRead(doc.getRoot(), initialSpreadsheetDocument),
          tabId,
        );
        if (!worksheet) throw new NotFoundException('Tab not found');

        const cell = getWorksheetCell(worksheet, ref);
        return {
          ref: sref,
          value: cell?.v ?? null,
          formula: cell?.f ?? null,
          // See the note in getCells: spread the Yorkie object to a plain
          // object so the style is not double-encoded as a JSON string.
          style: cell?.s ? { ...cell.s } : null,
        };
      },
      { syncMode: 'readonly' },
    );
  }

  @Put(':sref')
  async setCell(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('tabId') tabId: string,
    @Param('sref') sref: string,
    @Body() body: { value?: string; formula?: string; style?: unknown },
  ) {
    await this.assertSheetWrite(documentId, workspaceId);
    // Validate the ref and style before attaching so a bad payload 400s
    // cheaply, rather than opening a Yorkie document for a write that was
    // always going to fail.
    const ref = parseCellRef(sref);
    const style =
      body.style === undefined ? undefined : parseCellStyle(body.style);
    return this.yorkieService.withDocument(
      documentId,
      (doc) => {
        doc.update((root) => {
          const worksheet = worksheetOrThrow<Worksheet>(root, tabId);

          growToFit(worksheet, [ref]);
          updateWorksheetCell(
            worksheet,
            ref,
            (existing) => ({
              ...(existing ?? {}),
              v: body.value ?? existing?.v ?? '',
              f: body.formula ?? existing?.f,
              ...(style ? { s: { ...(existing?.s ?? {}), ...style } } : {}),
            }),
            sparseAxes(worksheet),
          );
        });

        return {
          ref: sref,
          value: body.value,
          formula: body.formula,
          ...(style ? { style } : {}),
        };
      },
      { initialRoot: initialSpreadsheetDocument() },
    );
  }

  @Delete(':sref')
  async deleteCell(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('tabId') tabId: string,
    @Param('sref') sref: string,
  ) {
    await this.assertSheetWrite(documentId, workspaceId);
    const ref = parseCellRef(sref);
    return this.yorkieService.withDocument(
      documentId,
      (doc) => {
        doc.update((root) => {
          const worksheet = worksheetOrThrow<Worksheet>(root, tabId);
          writeWorksheetCell(worksheet, ref, undefined, sparseAxes(worksheet));
        });

        return { ref: sref, deleted: true };
      },
      { initialRoot: initialSpreadsheetDocument() },
    );
  }

  @Patch()
  async batchUpdate(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('tabId') tabId: string,
    @Body() // Each entry is a `BatchCell`, `null` (delete), or the bare-value
    body // shorthand `parseBatchCell` resolves — so `unknown`, checked below.
    : { cells: Record<string, unknown> },
  ) {
    await this.assertSheetWrite(documentId, workspaceId);
    // The parameter type is a claim about client JSON, not a guarantee, and
    // nothing validates it: `Object.entries` throws a TypeError on a missing
    // or null `cells`, which Nest's default filter turns into a 500 (#1030).
    const cells: unknown = body?.cells;
    if (typeof cells !== 'object' || cells === null || Array.isArray(cells)) {
      throw new BadRequestException(
        "'cells' must be an object mapping A1 references to cell data",
      );
    }
    const rawEntries = Object.entries(cells as Record<string, unknown>);
    // Validate every ref, entry and style up front so a bad one 400s before
    // any write, rather than aborting a partially-applied doc.update.
    const parsedRefs: Record<string, Ref> = {};
    const styles: Record<string, ReturnType<typeof parseCellStyle>> = {};
    const entries: Array<[string, BatchCell | null]> = [];
    // Where the writes land. Deletes never grow the sheet.
    const written: Ref[] = [];
    for (const [ref, raw] of rawEntries) {
      parsedRefs[ref] = parseCellRef(ref);
      const cellData = parseBatchCell(ref, raw);
      entries.push([ref, cellData]);
      if (cellData) written.push(parsedRefs[ref]);
      if (cellData && cellData.style !== undefined) {
        styles[ref] = parseCellStyle(cellData.style);
      }
    }
    return this.yorkieService.withDocument(
      documentId,
      (doc) => {
        doc.update((root) => {
          const worksheet = worksheetOrThrow<Worksheet>(root, tabId);

          // Left to each cell, every new row rescans the whole axis through
          // the Yorkie proxy, and a large append holds the event loop long
          // enough for Yorkie's auth webhook to time out.
          growToFit(worksheet, written);
          const axes = sparseAxes(worksheet);

          for (const [ref, cellData] of entries) {
            const parsedRef = parsedRefs[ref];
            if (cellData === null) {
              writeWorksheetCell(worksheet, parsedRef, undefined, axes);
            } else {
              const style = styles[ref];
              updateWorksheetCell(
                worksheet,
                parsedRef,
                (existing) => ({
                  ...(existing ?? {}),
                  v: cellData.value ?? existing?.v ?? '',
                  f: cellData.formula ?? existing?.f,
                  ...(style ? { s: { ...(existing?.s ?? {}), ...style } } : {}),
                }),
                axes,
              );
            }
          }
        });

        return { updated: entries.length };
      },
      { initialRoot: initialSpreadsheetDocument() },
    );
  }
}

/**
 * Grow the axes once to fit every cell of a write. Every row up to the last is
 * created, so one far-away cell costs as much as filling the sheet down to it:
 * refuse that, but let a dense import add as many rows as it fills.
 *
 * A sparse worksheet has every row already, so only the grid bound applies.
 */
function growToFit(worksheet: Worksheet, written: Ref[]): void {
  if (!written.length) return;
  const sparse = isSparseWorksheet(worksheet);
  const check = (axis: 'row' | 'column', length: number, at: number[]) => {
    // Not `Math.max(...at)`: an import can outgrow the argument limit.
    const last = at.reduce((a, b) => Math.max(a, b), 0);
    const filled = new Set(at.filter((index) => index > length)).size;
    assertAxisGrowth(axis, sparse ? last : length, last, filled);
    return last;
  };
  const rows = check(
    'row',
    storedAxisOrder(worksheet, 'row')?.length ?? 0,
    written.map(({ r }) => r),
  );
  const cols = check(
    'column',
    storedAxisOrder(worksheet, 'column')?.length ?? 0,
    written.map(({ c }) => c),
  );
  // Listed, never made sparse: this process cannot see whether an open tab is
  // too old to read that, and the checks above keep the list short.
  listAxis(worksheet, 'row', rows);
  listAxis(worksheet, 'column', cols);
}

/** One entry of a batch body, after the bare-value shorthand is resolved. */
type BatchCell = { value?: string; formula?: string; style?: unknown };

/**
 * Resolve one batch entry, accepting the bare value the CLI's own recipes
 * pass — `{"A1": "Name"}` beside `{"A1": {"value": "Name"}}`.
 *
 * That shorthand is what `packages/cli/skills/sheets-write-cells.md`,
 * `packages/cli/skills/docs-manage.md`, `packages/cli/README.md` and
 * `docs/design/cli.md` all teach, and it used to reach the write loop
 * unexamined: `"Name".value` is `undefined`, so every cell those recipes
 * named was written **empty** and the response still counted it as updated.
 * Silently storing nothing is worse than refusing, so this reads the value
 * rather than rejecting it — refusing would 400 five published recipes.
 *
 * A leading `=` makes it a formula, the same rule `toCellPatch`
 * (`packages/cli/src/util/csv-parse.ts`) and `inferInput`
 * (`@wafflebase/sheets`) already apply: the two live in different fields
 * (`f` vs `v`), and a formula stored as a value is never evaluated.
 *
 * Anything else — `true`, `[…]` — is neither a cell nor a value any recipe
 * writes, and used to blank the cell just as quietly. Those are a 400.
 */
function parseBatchCell(ref: string, raw: unknown): BatchCell | null {
  if (raw === null) return null;
  if (typeof raw === 'string') {
    return raw.startsWith('=') ? { formula: raw } : { value: raw };
  }
  // JSON numbers: an agent writing `{"B2": 95}` means the number 95. `v` is
  // a string in the model, which is what the editor stores for typed digits.
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return { value: String(raw) };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestException(
      `'cells.${ref}' must be an object, a string, a number, or null`,
    );
  }
  return raw as BatchCell;
}

/**
 * A membership test for a range like "A1:C3" (corners in any order), or null
 * if the format is invalid. It checks a stored cell against the bounds rather
 * than enumerating the range: a whole-sheet range is ~17 billion refs, and a
 * row beyond 2^53 never advances, so enumeration could hang the event loop.
 * Bounds that are not safe integers match nothing.
 */
function rangeFilter(range: string): ((ref: string) => boolean) | null {
  const match = range.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i);
  if (!match) return null;
  const c1 = parseColumnLabel(match[1]);
  const r1 = Number(match[2]);
  const c2 = parseColumnLabel(match[3]);
  const r2 = Number(match[4]);
  if (![c1, r1, c2, r2].every(Number.isSafeInteger)) return () => false;
  const [top, bottom] = r1 <= r2 ? [r1, r2] : [r2, r1];
  const [left, right] = c1 <= c2 ? [c1, c2] : [c2, c1];
  return (ref) => {
    const { r, c } = parseRef(ref);
    return r >= top && r <= bottom && c >= left && c <= right;
  };
}
