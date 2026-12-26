import { Command } from 'commander';
import { getGlobalOpts, getClient, getConfig } from './root.js';
import {
  output,
  outputError,
  parseOutputFormat,
  forwardUpstreamError,
} from '../output/formatter.js';
import { printDryRun } from '../client/dry-run.js';
import { seg } from '../client/url.js';
import type { SheetChart } from '../client/http-client.js';
import { isPlainObject, unwrap } from './payload.js';

/**
 * Worksheet charts — the `charts` collection of one spreadsheet tab.
 *
 * `get` reads it; `set` REPLACES it. The endpoint is keyed by each chart's
 * `id`, so a chart missing from the payload is deleted — which is why `set`
 * is registered as `destructive` in the schema registry rather than `write`,
 * and why the help string says "Replace". `update` and `delete` act on one
 * chart and leave the others alone.
 */
export function registerSheetsChartsCommand(parent: Command) {
  const charts = parent
    .command('charts')
    .alias('chart')
    .description('Read and write worksheet charts');

  charts
    .command('get <doc-id>')
    .description('Get the charts on a spreadsheet tab')
    .option('--tab <tab-id>', 'Tab ID', 'tab-1')
    .action(async function (this: Command, docId: string) {
      const opts = getGlobalOpts(this);
      const { tab } = this.opts<{ tab: string }>();

      if (opts.dryRun) {
        printDryRun(
          getConfig(opts),
          'GET',
          `/documents/${seg(docId)}/tabs/${seg(tab)}/charts`,
        );
        return;
      }

      try {
        const fmt = parseOutputFormat(opts.format);
        const res = await getClient(opts).getCharts(docId, tab);
        if (!res.ok) return forwardUpstreamError(res, this);
        output(res.data, fmt);
      } catch (e) {
        outputError(e, this);
      }
    });

  charts
    .command('set <doc-id>')
    .description(
      'Replace all charts on a tab (JSON from stdin or --data; omitted charts are deleted)',
    )
    .option('--tab <tab-id>', 'Tab ID', 'tab-1')
    .option('--data <json>', 'Chart data as JSON string')
    .action(async function (this: Command, docId: string) {
      const opts = getGlobalOpts(this);
      const { tab, data: dataStr } = this.opts<{
        tab: string;
        data?: string;
      }>();

      const payload = await readJsonPayload(this, dataStr);
      if (!payload.ok) return;
      const parsed = payload.value;

      // Both spellings are accepted so `charts get` output pipes straight back
      // into `charts set`: GET answers `{ "charts": [...] }`, while the bare
      // array is the payload shape `cells batch` established. Unwrapped here,
      // BEFORE the dry-run branch, because the printed body is the wire body —
      // previewing `{ charts: { charts: [...] } }` would preview a request the
      // server rejects with a 400, and the shape check has to fail the same way
      // whether or not `--dry-run` was passed.
      const list =
        parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as { charts?: unknown }).charts
          : parsed;
      if (!Array.isArray(list)) {
        outputError(
          new Error(
            `Invalid chart data${dataStr ? ' in --data' : ' on stdin'}: ` +
              'expected a JSON array of charts, or an object { "charts": [ ... ] }.',
          ),
          this,
        );
        return;
      }
      const chartList = list as SheetChart[];

      try {
        // Inside the try, ahead of `--format` validation: the preview is
        // built from ids, and `seg()` refuses a `.` / `..` one. That refusal
        // has to reach `outputError` as the error envelope rather than
        // escape the handler as a rejected action promise.
        if (opts.dryRun) {
          printDryRun(
            getConfig(opts),
            'PUT',
            `/documents/${seg(docId)}/tabs/${seg(tab)}/charts`,
            { charts: chartList },
          );
          return;
        }

        const fmt = parseOutputFormat(opts.format);
        const res = await getClient(opts).setCharts(docId, tab, chartList);
        if (!res.ok) return forwardUpstreamError(res, this);
        output(res.data, fmt);
      } catch (e) {
        outputError(e, this);
      }
    });
  charts
    .command('update <doc-id> <chart-id>')
    .description(
      'Change fields of one chart (JSON from stdin or --data; null resets an optional field)',
    )
    .option('--tab <tab-id>', 'Tab ID', 'tab-1')
    .option('--data <json>', 'Fields to change as a JSON object')
    .action(async function (this: Command, docId: string, chartId: string) {
      const opts = getGlobalOpts(this);
      const { tab, data: dataStr } = this.opts<{
        tab: string;
        data?: string;
      }>();

      const payload = await readJsonPayload(this, dataStr);
      if (!payload.ok) return;
      // Unwrapped and checked before the dry run, as in `set`.
      const patch = unwrap(payload.value, 'chart');
      if (!isPlainObject(patch)) {
        outputError(
          new Error(
            `Invalid chart data${dataStr ? ' in --data' : ' on stdin'}: ` +
              'expected a JSON object of the fields to change.',
          ),
          this,
        );
        return;
      }

      try {
        if (opts.dryRun) {
          printDryRun(
            getConfig(opts),
            'PATCH',
            `/documents/${seg(docId)}/tabs/${seg(tab)}/charts/${seg(chartId)}`,
            { chart: patch },
          );
          return;
        }

        const fmt = parseOutputFormat(opts.format);
        const res = await getClient(opts).updateChart(
          docId,
          tab,
          chartId,
          patch,
        );
        if (!res.ok) return forwardUpstreamError(res, this);
        output(res.data, fmt);
      } catch (e) {
        outputError(e, this);
      }
    });

  charts
    .command('delete <doc-id> <chart-id>')
    .description('Delete one chart; its data stays')
    .option('--tab <tab-id>', 'Tab ID', 'tab-1')
    .action(async function (this: Command, docId: string, chartId: string) {
      const opts = getGlobalOpts(this);
      const { tab } = this.opts<{ tab: string }>();

      try {
        if (opts.dryRun) {
          printDryRun(
            getConfig(opts),
            'DELETE',
            `/documents/${seg(docId)}/tabs/${seg(tab)}/charts/${seg(chartId)}`,
          );
          return;
        }

        const fmt = parseOutputFormat(opts.format);
        const res = await getClient(opts).deleteChart(docId, tab, chartId);
        if (!res.ok) return forwardUpstreamError(res, this);
        output(res.data, fmt);
      } catch (e) {
        outputError(e, this);
      }
    });
}

/**
 * Parse the payload inside a try: malformed JSON is user input, and the
 * message has to name whether it came from `--data` or stdin, which the bare
 * `SyntaxError` that `runCli` would envelope does not. `ok: false` means the
 * error has been written and the handler must stop.
 */
async function readJsonPayload(
  cmd: Command,
  dataStr: string | undefined,
): Promise<{ ok: true; value: unknown } | { ok: false }> {
  try {
    let raw: string;
    if (dataStr) {
      raw = dataStr;
    } else {
      const chunks: Buffer[] = [];
      for await (const chunk of process.stdin) {
        chunks.push(chunk as Buffer);
      }
      raw = Buffer.concat(chunks).toString('utf-8');
    }
    return { ok: true, value: JSON.parse(raw) };
  } catch (e) {
    outputError(
      new Error(
        `Invalid JSON chart data${dataStr ? ' in --data' : ' on stdin'}: ${
          e instanceof Error ? e.message : String(e)
        }`,
      ),
      cmd,
    );
    return { ok: false };
  }
}
