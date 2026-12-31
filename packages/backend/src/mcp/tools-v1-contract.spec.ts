import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { z } from 'zod';
import { ApiV1Module } from '../api/v1/api-v1.module';
import { FormModule } from '../form/form.module';
import { runTool, TOOLS, type ToolDef } from './tools';
import type { V1Client } from './v1-client';
import type { ContractCase } from './contract-fixtures/types';
import { FIXTURES as GUIDE_FIXTURES } from './contract-fixtures/guide';
import { FIXTURES as IMAGES_FIXTURES } from './contract-fixtures/images';
import { FIXTURES as BOARDS_FIXTURES } from './contract-fixtures/boards';
import { FIXTURES as PREVIEW_FIXTURES } from './contract-fixtures/preview';
import { FIXTURES as SLIDES_FIXTURES } from './contract-fixtures/slides';
import { FIXTURES as DOCS_FIXTURES } from './contract-fixtures/docs';
import { FIXTURES as FIELDS_FIXTURES } from './contract-fixtures/fields';
import { FIXTURES as EXPORT_FIXTURES } from './contract-fixtures/export';

/**
 * Every MCP tool must call `/api/v1` routes that exist.
 *
 * The per-tool specs check each tool against a hand-written fake route
 * table, which proves the tool sends what its author meant — not that a
 * controller answers it. A typo'd path or wrong verb passes those specs and
 * 404s in production. So this one builds the real table from the Nest
 * metadata of the modules that serve `/api/v1` (the approach of
 * `api/v1/route-collision.spec.ts`), runs every tool in `TOOLS` against a
 * recording client, and asserts each recorded (method, path) matches a
 * registered route.
 *
 * Arguments come from each tool's input schema (`argsFromSchema`): the
 * first enum value, a number at its minimum, one-element arrays, required
 * fields only. A tool whose handler needs a particular shape (an A1 range,
 * a document of a given type) gets a fixture in `FIXTURES`, keyed by tool
 * name; a fixture for a tool that is not in `TOOLS` is ignored. A tool whose
 * generated call reaches no route fails with a message asking for one.
 */

// ------------------------------------------------------------ route table

type Route = { method: string; segments: string[] };

const V1_MODULES = [ApiV1Module, FormModule];

function v1Routes(): Route[] {
  const routes: Route[] = [];
  for (const mod of V1_MODULES) {
    const controllers =
      (Reflect.getMetadata('controllers', mod) as unknown[] | undefined) ?? [];
    for (const controller of controllers) {
      const ctor = controller as new (...args: never[]) => object;
      const prefixes = asPaths(Reflect.getMetadata(PATH_METADATA, ctor));
      const proto = ctor.prototype as Record<string, unknown>;
      for (const key of Object.getOwnPropertyNames(proto)) {
        if (key === 'constructor') continue;
        const handler = proto[key];
        if (typeof handler !== 'function') continue;
        const suffixes = Reflect.getMetadata(PATH_METADATA, handler) as
          | string
          | string[]
          | undefined;
        if (suffixes === undefined) continue;
        const verb =
          RequestMethod[
            Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod
          ];
        for (const prefix of prefixes) {
          for (const suffix of asPaths(suffixes)) {
            routes.push({
              method: verb,
              segments: split(`${prefix}/${suffix}`),
            });
          }
        }
      }
    }
  }
  return routes;
}

function asPaths(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  return [typeof value === 'string' ? value : ''];
}

function split(path: string): string[] {
  return path.split('/').filter(Boolean);
}

function matches(route: Route, method: string, segments: string[]): boolean {
  if (route.method !== method && route.method !== 'ALL') return false;
  if (route.segments.length !== segments.length) return false;
  return route.segments.every(
    (s, i) => s.startsWith(':') || s === decodeURIComponent(segments[i]),
  );
}

// ------------------------------------------------------------ fake client

type Call = { method: string; path: string };

/** What the fake answers: enough shape for handlers to take their next step. */
function respond(path: string, docType: string): unknown {
  const parts = split(path);
  if (parts.at(-1) === 'tabs') {
    return { tabs: [{ id: 'tab-1', name: 'Sheet1', type: 'sheet' }] };
  }
  if (parts.length === 2 && parts[0] === 'documents') {
    return { id: parts[1], title: 'Fixture', type: docType };
  }
  if (parts.at(-1) === 'charts') {
    return { charts: [{ id: 'chart-1', type: 'bar', sourceRange: 'A1:B5' }] };
  }
  if (parts.at(-1) === 'replies') {
    return { comment: { id: 'c-1', body: 'x', createdAt: 0 } };
  }
  return {};
}

function recordingClient(docType: string) {
  const calls: Call[] = [];
  const request = (method: string, path: string) => {
    calls.push({ method, path });
    return Promise.resolve(respond(path, docType));
  };
  const v1 = {
    workspaceId: 'ws-1',
    get: (path: string) => request('GET', path),
    post: (path: string) => request('POST', path),
    patch: (path: string) => request('PATCH', path),
    delete: (path: string) => request('DELETE', path),
    request: (method: string, path: string) => request(method, path),
  } as unknown as V1Client;
  return { v1, calls };
}

// ------------------------------------------------------------ arguments

type JsonSchema = {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  minimum?: number;
  exclusiveMinimum?: number;
  minLength?: number;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  anyOf?: JsonSchema[];
};

function valueFor(schema: JsonSchema): unknown {
  if (schema.const !== undefined) return schema.const;
  if (schema.enum?.length) return schema.enum[0];
  if (schema.anyOf?.length) return valueFor(schema.anyOf[0]);
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  switch (type) {
    case 'string':
      return 'id-1';
    case 'integer':
    case 'number':
      if (schema.minimum !== undefined) return Math.max(schema.minimum, 1);
      if (schema.exclusiveMinimum !== undefined) {
        return schema.exclusiveMinimum + 1;
      }
      return 1;
    case 'boolean':
      return false;
    case 'array':
      return schema.items ? [valueFor(schema.items)] : [];
    case 'object': {
      const out: Record<string, unknown> = {};
      for (const key of schema.required ?? []) {
        out[key] = valueFor(schema.properties?.[key] ?? {});
      }
      return out;
    }
    default:
      return null;
  }
}

function argsFromSchema(def: ToolDef): Record<string, unknown> {
  return valueFor(z.toJSONSchema(def.inputSchema) as JsonSchema) as Record<
    string,
    unknown
  >;
}

/**
 * One run of a tool: arguments merged over the schema-generated ones, and
 * the document type the fake reports for `GET documents/:id`.
 */
type Case = ContractCase;

const FIXTURES: Record<string, Case[]> = {
  ...GUIDE_FIXTURES,
  ...IMAGES_FIXTURES,
  ...BOARDS_FIXTURES,
  ...PREVIEW_FIXTURES,
  ...SLIDES_FIXTURES,
  ...DOCS_FIXTURES,
  ...FIELDS_FIXTURES,
  ...EXPORT_FIXTURES,
  // One case per branch: each document type reads different routes.
  read_document: ['note', 'doc', 'slides', 'board', 'form', 'sheet', 'pdf'].map(
    (docType) => ({ docType }),
  ),
  sheets_read_range: [{ args: { range: 'A1:B2' } }],
  sheets_write_range: [{ args: { anchor: 'A1', values: [['x']] } }],
  comment_add: [
    { args: {} },
    { args: { ref: 'C4' } },
    { args: { slide_id: 's1', element_id: 'e1' } },
    { args: { page_index: 0, rect: { x: 0, y: 0, w: 0.5, h: 0.5 } } },
  ],
  docs_insert_markdown: [{ args: { markdown: '# Hi' } }],
  board_add_stickies: [{ args: { texts: ['a'] } }],
  slides_add_element: [
    { args: { type: 'text', x: 0, y: 0, width: 10, height: 10, text: 'x' } },
  ],
  slides_lint: [{ args: { slide: 2, rules: ['overflow'] } }],
  sheets_format_range: [{ args: { range: 'A1:B2', bold: true } }],
  sheets_set_dimensions: [
    { args: { column_widths: { A: 120 }, row_heights: { '1': 30 } } },
    { args: { freeze_rows: 1 } },
  ],
  sheets_rename_tab: [{ args: { tab_id: 'tab-1', name: 'Budget' } }],
  sheets_delete_tab: [{ args: { tab_id: 'tab-1' } }],
  sheets_add_chart: [{ args: { type: 'bar', data_range: 'A1:B5' } }],
  sheets_update_chart: [{ args: { chart_id: 'chart-1', type: 'line' } }],
  sheets_add_conditional_format: [
    { args: { range: 'A1:A5', condition: 'isEmpty', style: { bold: true } } },
  ],
  sheets_insert_image: [
    {
      args: {
        url: 'https://example.com/logo.png',
        anchor: 'A1',
        width: 100,
        height: 50,
      },
    },
  ],
};

// ------------------------------------------------------------ the contract

describe('MCP tools call real /api/v1 routes', () => {
  const routes = v1Routes();

  it('reads the route table from the v1 modules', () => {
    expect(routes.length).toBeGreaterThan(50);
  });

  const cases = TOOLS.flatMap((def) =>
    (FIXTURES[def.name] ?? [{}]).map(
      (c, i) => [`${def.name}#${i + 1}`, def, c] as const,
    ),
  );

  it.each(cases)('%s', async (_label, def, c) => {
    const { v1, calls } = recordingClient(c.docType ?? 'doc');
    const args = { ...argsFromSchema(def), ...(c.args ?? {}) };
    const result = await runTool(def, args, { v1 });

    if (result.isError) {
      throw new Error(
        `${def.name} failed with generated args ${JSON.stringify(args)}: ` +
          `${result.content.map((x) => ('text' in x ? x.text : '')).join(' ')}. ` +
          'Add a fixture for it in FIXTURES.',
      );
    }
    if (c.noCalls) expect(calls).toHaveLength(0);
    else if (c.docType !== 'pdf') expect(calls.length).toBeGreaterThan(0);

    const missing = calls
      .filter(
        ({ method, path }) =>
          !routes.some((r) =>
            matches(r, method, [
              'api',
              'v1',
              'workspaces',
              'ws-1',
              ...split(path),
            ]),
          ),
      )
      .map(({ method, path }) => `${method} ${path}`);
    expect(missing).toEqual([]);
  });

  it('flags an unknown route (the check is not vacuous)', () => {
    const segments = ['api', 'v1', 'workspaces', 'ws-1', 'documents', 'd1'];
    expect(routes.some((r) => matches(r, 'GET', segments))).toBe(true);
    expect(
      routes.some((r) => matches(r, 'GET', [...segments, 'no-such-route'])),
    ).toBe(false);
    expect(routes.some((r) => matches(r, 'PUT', [...segments, 'lint']))).toBe(
      false,
    );
  });
});
