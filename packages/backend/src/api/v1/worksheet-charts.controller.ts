import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  applyChartPatch,
  initialSpreadsheetDocument,
  safeWorksheetRecordKeys,
} from '@wafflebase/sheets';
import type { SheetChart } from '@wafflebase/sheets';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { YorkieService } from '../../yorkie/yorkie.service';
import { DocumentService } from '../../document/document.service';
import { assertSheetDocument } from './sheet-document.util';
import {
  assertStylesFit,
  parseChartEntry,
  parseChartPatch,
  parseCharts,
} from '../../yorkie/worksheet-charts';
import { unwrapJson } from '../../yorkie/yorkie-json';
import { findWorksheet, worksheetOrThrow } from './worksheet-lookup.util';

/**
 * Chart collection for a spreadsheet tab. A chart is a `SheetChart` (type,
 * source range, anchor, geometry). GET returns the charts as an array; PUT
 * replaces the whole collection (keyed by each chart's id), so omitting a
 * chart deletes it. Bodies are validated before the write and GET returns
 * plain JSON since a Yorkie value's toJSON would serialize as a string.
 * POST adds one chart in a single update and leaves the others alone, so a
 * caller adding a chart never has to read and replace the collection. PATCH
 * and DELETE do the same for one existing chart, so a concurrent edit of
 * another field or chart survives.
 */
@Controller('api/v1/workspaces/:workspaceId/documents/:documentId/tabs/:tabId')
@UseGuards(CombinedAuthGuard, WorkspaceScopeGuard, ApiKeyWriteScopeGuard)
export class ApiV1WorksheetChartsController {
  constructor(
    private readonly yorkieService: YorkieService,
    private readonly documentService: DocumentService,
  ) {}

  private assertSheetDocument(documentId: string, workspaceId: string) {
    return assertSheetDocument(
      this.documentService,
      'Worksheet charts',
      documentId,
      workspaceId,
    );
  }

  private readCharts(source: unknown): SheetChart[] {
    const out: SheetChart[] = [];
    if (source && typeof source === 'object') {
      for (const value of Object.values(source)) {
        // `unwrapJson`, never a spread and never `detachYorkieValue`. A chart
        // is a Yorkie object proxy: its own `toJSON` walks the CRDT and hands
        // back fully-detached nested JSON, while `{ ...proxy }` copies the
        // nested `seriesColumns` *array proxy* straight into the response,
        // where `res.json()` dies on `value.toJSON is not a function`.
        // `detachYorkieValue` does not save it either — it branches on
        // `Array.isArray`, which is false for an array proxy, so the array
        // comes back as `{createdAt, movedAt}` CRDT metadata. Same reasoning
        // as `readSlidesRoot` in `yorkie/slides-tree.ts`.
        const chart = unwrapJson<SheetChart>(value);
        if (chart && typeof chart === 'object') out.push(chart);
      }
    }
    return out;
  }

  @Get('charts')
  async getCharts(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('tabId') tabId: string,
  ) {
    await this.assertSheetDocument(documentId, workspaceId);
    return this.yorkieService.withDocument(
      documentId,
      (doc) => {
        const ws = findWorksheet<{ charts?: unknown }>(doc.getRoot(), tabId);
        return { charts: this.readCharts(ws?.charts) };
      },
      { syncMode: 'readonly' },
    );
  }

  @Put('charts')
  async setCharts(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('tabId') tabId: string,
    @Body() body: unknown,
  ) {
    await this.assertSheetDocument(documentId, workspaceId);
    const charts = parseCharts(body);
    return this.yorkieService.withDocument(
      documentId,
      (doc) => {
        doc.update((root) => {
          const ws = worksheetOrThrow<{
            charts?: Record<string, SheetChart>;
          }>(root, tabId);
          ws.charts = {};
          for (const chart of charts) ws.charts[chart.id] = chart;
        });
        return { charts };
      },
      { initialRoot: initialSpreadsheetDocument() },
    );
  }

  @Post('charts')
  async addChart(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('tabId') tabId: string,
    @Body() body: unknown,
  ) {
    await this.assertSheetDocument(documentId, workspaceId);
    const chart = parseChartEntry(body);
    return this.yorkieService.withDocument(
      documentId,
      (doc) => {
        // Checked before `doc.update`: throwing inside it would leave an
        // aborted change on the document.
        const ws = worksheetOrThrow<{ charts?: Record<string, unknown> }>(
          doc.getRoot(),
          tabId,
        );
        if (safeWorksheetRecordKeys(ws.charts).includes(chart.id)) {
          throw new ConflictException(`Chart "${chart.id}" already exists`);
        }
        doc.update((root) => {
          const target = worksheetOrThrow<{
            charts?: Record<string, SheetChart>;
          }>(root, tabId);
          target.charts ??= {};
          target.charts[chart.id] = chart;
        });
        return { chart };
      },
      { initialRoot: initialSpreadsheetDocument() },
    );
  }

  @Patch('charts/:chartId')
  async updateChart(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('tabId') tabId: string,
    @Param('chartId') chartId: string,
    @Body() body: unknown,
  ) {
    await this.assertSheetDocument(documentId, workspaceId);
    const patch = parseChartPatch(body);
    return this.yorkieService.withDocument(
      documentId,
      (doc) => {
        const current = chartsWith(doc.getRoot(), tabId, chartId)[chartId];
        assertStylesFit(current, patch);
        doc.update((root) => {
          applyChartPatch(chartsWith(root, tabId, chartId)[chartId], patch);
        });
        const charts = chartsWith(doc.getRoot(), tabId, chartId);
        return { chart: unwrapJson<SheetChart>(charts[chartId]) };
      },
      { initialRoot: initialSpreadsheetDocument() },
    );
  }

  @Delete('charts/:chartId')
  async deleteChart(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('tabId') tabId: string,
    @Param('chartId') chartId: string,
  ) {
    await this.assertSheetDocument(documentId, workspaceId);
    return this.yorkieService.withDocument(
      documentId,
      (doc) => {
        chartsWith(doc.getRoot(), tabId, chartId);
        doc.update((root) => {
          delete chartsWith(root, tabId, chartId)[chartId];
        });
        return { id: chartId, deleted: true };
      },
      { initialRoot: initialSpreadsheetDocument() },
    );
  }
}

/**
 * The charts of a tab, one of which is `chartId`; 404 otherwise. Called on the
 * root before `doc.update` too, since throwing inside it would leave an
 * aborted change on the document. Membership as in `findWorksheet`.
 */
function chartsWith(
  root: Parameters<typeof worksheetOrThrow>[0],
  tabId: string,
  chartId: string,
): Record<string, SheetChart> {
  const { charts } = worksheetOrThrow<{ charts?: Record<string, SheetChart> }>(
    root,
    tabId,
  );
  if (!charts || !safeWorksheetRecordKeys(charts).includes(chartId)) {
    throw new NotFoundException('Chart not found');
  }
  return charts;
}
