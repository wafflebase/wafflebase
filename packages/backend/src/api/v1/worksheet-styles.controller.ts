import {
  Body,
  ConflictException,
  Controller,
  Get,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  initialSpreadsheetDocument,
  normalizeRangeStylePatch,
  pruneShadowedRangeStylePatches,
} from '@wafflebase/sheets';
import type {
  CellStyle,
  RangeStylePatch,
  WorksheetGridShape,
} from '@wafflebase/sheets';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { YorkieService } from '../../yorkie/yorkie.service';
import { DocumentService } from '../../document/document.service';
import { assertSheetDocument } from './sheet-document.util';
import {
  cellStyleOverrides,
  parseRangeStyles,
  MAX_RANGE_STYLE_PATCHES,
  parseRangeStylesAppend,
  parseSheetStyle,
  shadowedRangeStyleIndices,
} from '../../yorkie/worksheet-styles';
import { findWorksheet, worksheetOrThrow } from './worksheet-lookup.util';

/**
 * Range-scoped and whole-sheet formatting for a spreadsheet tab. `range-styles`
 * is the compact range-style layer (`{ range, style }` patches); `sheet-style`
 * is the single sheet-wide `CellStyle`. A PUT validates then writes; a GET
 * returns plain JSON (range patches are re-normalized, the sheet style is
 * spread) since a Yorkie value's toJSON would serialize as a string.
 * POST `range-styles` appends patches on top of the layer in one update, the
 * way the editor applies formatting, without replacing what is stored.
 */
@Controller('api/v1/workspaces/:workspaceId/documents/:documentId/tabs/:tabId')
@UseGuards(CombinedAuthGuard, WorkspaceScopeGuard, ApiKeyWriteScopeGuard)
export class ApiV1WorksheetStylesController {
  constructor(
    private readonly yorkieService: YorkieService,
    private readonly documentService: DocumentService,
  ) {}

  private assertSheetDocument(documentId: string, workspaceId: string) {
    return assertSheetDocument(
      this.documentService,
      'Worksheet styles',
      documentId,
      workspaceId,
    );
  }

  @Get('range-styles')
  async getRangeStyles(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('tabId') tabId: string,
  ) {
    await this.assertSheetDocument(documentId, workspaceId);
    return this.yorkieService.withDocument(
      documentId,
      (doc) => {
        const ws = findWorksheet<{ rangeStyles?: RangeStylePatch[] }>(
          doc.getRoot(),
          tabId,
        );
        const rangeStyles = (ws?.rangeStyles ?? [])
          .map((p) => normalizeRangeStylePatch(p))
          .filter((p): p is RangeStylePatch => Boolean(p));
        return { rangeStyles };
      },
      { syncMode: 'readonly' },
    );
  }

  @Put('range-styles')
  async setRangeStyles(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('tabId') tabId: string,
    @Body() body: unknown,
  ) {
    await this.assertSheetDocument(documentId, workspaceId);
    const rangeStyles = parseRangeStyles(body);
    return this.yorkieService.withDocument(
      documentId,
      (doc) => {
        doc.update((root) => {
          worksheetOrThrow(root, tabId).rangeStyles = rangeStyles;
        });
        return { rangeStyles };
      },
      { initialRoot: initialSpreadsheetDocument() },
    );
  }

  @Post('range-styles')
  async addRangeStyles(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('tabId') tabId: string,
    @Body() body: unknown,
  ) {
    await this.assertSheetDocument(documentId, workspaceId);
    // A patch a later one in the same batch overrides would be dead weight.
    const rangeStyles = pruneShadowedRangeStylePatches(
      parseRangeStylesAppend(body),
    );
    return this.yorkieService.withDocument(
      documentId,
      (doc) => {
        // Decided before `doc.update`: throwing inside it would leave an
        // aborted change on the document.
        const ws = worksheetOrThrow<
          WorksheetGridShape & { rangeStyles?: RangeStylePatch[] }
        >(doc.getRoot(), tabId);
        const stored = readLayer(ws.rangeStyles);
        const drop = shadowedRangeStyleIndices(stored, rangeStyles);
        // A soft cap: `stored` is this request's attach-time snapshot, and
        // nothing serializes appends to one document across requests (each
        // `withDocument` attaches its own client). Appends that read the same
        // snapshot each pass the check and add at most
        // MAX_APPENDED_RANGE_STYLES net patches, so the layer can end up
        // above the cap by at most that much per concurrent append (editor
        // clients, which append without this check, aside). The next append
        // sees the merged layer and is refused, so growth stays bounded.
        const size = stored.length - drop.length + rangeStyles.length;
        if (size > MAX_RANGE_STYLE_PATCHES && size > stored.length) {
          throw new ConflictException(
            `This tab already has ${stored.length} range styles; an append ` +
              `may not grow it past ${MAX_RANGE_STYLE_PATCHES}. Read the ` +
              `layer, compact it and write it back with PUT range-styles.`,
          );
        }
        // Cells in range that set a patched key for themselves would still
        // render their own value over the range style.
        const overrides = cellStyleOverrides(ws, rangeStyles);
        doc.update((root) => {
          const target = worksheetOrThrow<
            WorksheetGridShape & { rangeStyles?: RangeStylePatch[] }
          >(root, tabId);
          // Element-wise deletes and pushes on the same array, never a
          // reassignment, matching the editor's `addRangeStyle`: a
          // concurrent edit to other entries merges instead of being lost.
          // Fully shadowed patches go so repeated formatting stays compact;
          // later patches win per key, so the rendering is unchanged.
          if (!target.rangeStyles) target.rangeStyles = [];
          const layer = target.rangeStyles;
          for (const index of [...drop].reverse()) deleteAt(layer, index);
          for (const patch of rangeStyles) layer.push(patch);
          // Field-level writes on each cell's own style, as the editor's
          // format-selection rewrites them (`applyStylePatchToExistingCells`):
          // a concurrent edit to another key or cell still merges.
          for (const { key, style } of overrides) {
            const own = target.cells?.[key]?.s as
              | Record<string, unknown>
              | undefined;
            if (!own) continue;
            for (const [k, v] of Object.entries(style)) own[k] = v;
          }
        });
        return { rangeStyles };
      },
      { initialRoot: initialSpreadsheetDocument() },
    );
  }

  @Get('sheet-style')
  async getSheetStyle(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('tabId') tabId: string,
  ) {
    await this.assertSheetDocument(documentId, workspaceId);
    return this.yorkieService.withDocument(
      documentId,
      (doc) => {
        const ws = findWorksheet<{ sheetStyle?: CellStyle }>(
          doc.getRoot(),
          tabId,
        );
        return { style: ws?.sheetStyle ? { ...ws.sheetStyle } : null };
      },
      { syncMode: 'readonly' },
    );
  }

  @Put('sheet-style')
  async setSheetStyle(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('tabId') tabId: string,
    @Body() body: unknown,
  ) {
    await this.assertSheetDocument(documentId, workspaceId);
    const style = parseSheetStyle(body);
    return this.yorkieService.withDocument(
      documentId,
      (doc) => {
        doc.update((root) => {
          const ws = worksheetOrThrow<{ sheetStyle?: CellStyle }>(root, tabId);
          if (style === null) delete ws.sheetStyle;
          else ws.sheetStyle = { ...(ws.sheetStyle ?? {}), ...style };
        });
        return { style };
      },
      { initialRoot: initialSpreadsheetDocument() },
    );
  }
}

/** The stored layer, normalized per entry; an unreadable entry is undefined. */
function readLayer(
  layer: RangeStylePatch[] | undefined,
): Array<RangeStylePatch | undefined> {
  const out: Array<RangeStylePatch | undefined> = [];
  const length = layer?.length ?? 0;
  for (let i = 0; i < length; i++) {
    try {
      out.push(normalizeRangeStylePatch(layer![i]));
    } catch {
      out.push(undefined);
    }
  }
  return out;
}

/**
 * Delete one element by index. A Yorkie array proxy deletes the CRDT element
 * (`JSONArray.delete`); a plain array (unit-test roots) splices.
 */
function deleteAt(layer: RangeStylePatch[], index: number): void {
  const crdt = layer as unknown as { delete?: (index: number) => unknown };
  if (typeof crdt.delete === 'function') crdt.delete(index);
  else layer.splice(index, 1);
}
