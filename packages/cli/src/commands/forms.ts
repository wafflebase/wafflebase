import { Command } from 'commander';
import { readFileSync } from 'node:fs';
import type { FormAnswers, FormResponsesPage } from '@wafflebase/core/forms';
import { getGlobalOpts, getClient, getConfig } from './root.js';
import {
  output,
  outputError,
  parseOutputFormat,
  forwardUpstreamError,
  type OutputFormat,
} from '../output/formatter.js';
import { printDryRun, printDryRunUrl } from '../client/dry-run.js';
import {
  createForm,
  formPath,
  formResponsesPath,
  getFormDefinition,
  getFormStatus,
  linkBody,
  linkForm,
  listFormResponses,
  publicFormUrl,
  publishForm,
  putFormDefinition,
  submitFormResponse,
} from '../client/forms.js';
import { UserError } from '../errors.js';
import { isPlainObject } from './payload.js';

/**
 * `wafflebase forms` — the agent surface of Forms (docs/design/forms/forms.md
 * § Agents and integrations). The definition (questions, sections, theme,
 * settings) is read and replaced whole through `/forms/:id/definition`; the
 * server sanitizes it and answers a malformed one with a 400 naming the path.
 * Shape checks stay there — the CLI only insists on a JSON object.
 */

/** A whole-number flag, refused locally rather than sent as `NaN`. */
function parseCount(flag: string, value: string | undefined, min: number) {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value) || Number(value) < min) {
    throw new UserError(
      'INVALID_ARGUMENT',
      `${flag} must be a whole number${min > 0 ? ` of at least ${min}` : ''}`,
    );
  }
  return Number(value);
}

/** A `--from-json` file holding a definition object. */
export function readDefinitionFile(file: string): Record<string, unknown> {
  let raw: string;
  try {
    raw = readFileSync(file, 'utf-8');
  } catch (e) {
    throw new UserError(
      'INVALID_ARGUMENT',
      `Cannot read --from-json file ${file}: ${
        e instanceof Error ? e.message : String(e)
      }`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new UserError(
      'INVALID_ARGUMENT',
      `Invalid JSON in --from-json file ${file}: ${
        e instanceof Error ? e.message : String(e)
      }`,
    );
  }
  if (!isPlainObject(parsed)) {
    throw new UserError(
      'INVALID_ARGUMENT',
      '--from-json must hold a form definition object',
    );
  }
  return parsed;
}

/** The definition to store for `create`: its own title, else `--title`. */
function definitionWithTitle(
  definition: Record<string, unknown>,
  title: string,
): Record<string, unknown> {
  const own = definition.title;
  return typeof own === 'string' && own.trim() !== ''
    ? definition
    : { ...definition, title };
}

/**
 * A responses page for `--format`. JSON and YAML keep the page as the server
 * sent it; table and CSV get one row object per response keyed by column
 * title, which is what those renderers lay out.
 */
export function responsesForFormat(
  page: FormResponsesPage,
  fmt: OutputFormat,
): unknown {
  if (fmt === 'json' || fmt === 'yaml') return page;
  const seen = new Map<string, number>();
  const titles = page.columns.map((c) => {
    const n = (seen.get(c.title) ?? 0) + 1;
    seen.set(c.title, n);
    return n === 1 ? c.title : `${c.title} (${n})`;
  });
  return page.rows.map((row) =>
    Object.fromEntries(titles.map((t, i) => [t, row[i] ?? ''])),
  );
}

/**
 * `--answers` as inline JSON or a path to a JSON file: an object of question
 * id → string (or string array for checkboxes).
 */
export function parseAnswers(value: string): FormAnswers {
  const inline = value.trimStart().startsWith('{');
  let raw: string;
  if (inline) {
    raw = value;
  } else {
    try {
      raw = readFileSync(value, 'utf-8');
    } catch (e) {
      throw new UserError(
        'INVALID_ARGUMENT',
        `--answers is neither a JSON object nor a readable file: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new UserError(
      'INVALID_ARGUMENT',
      `Invalid JSON in --answers${inline ? '' : ` file ${value}`}: ${
        e instanceof Error ? e.message : String(e)
      }`,
    );
  }
  // Accept the request body shape too, so a saved `{ answers }` replays.
  if (isPlainObject(parsed) && isPlainObject(parsed.answers)) {
    parsed = parsed.answers;
  }
  if (!isPlainObject(parsed)) {
    throw new UserError(
      'INVALID_ARGUMENT',
      '--answers must be a JSON object of question id to answer',
    );
  }
  for (const [id, answer] of Object.entries(parsed)) {
    const ok =
      typeof answer === 'string' ||
      (Array.isArray(answer) && answer.every((a) => typeof a === 'string'));
    if (!ok) {
      throw new UserError(
        'INVALID_ARGUMENT',
        `Answer for "${id}" must be a string, or an array of option ids for checkboxes`,
      );
    }
  }
  return parsed as FormAnswers;
}

/** Most errors a rejected submission lists on stderr. */
const MAX_LISTED_ERRORS = 20;

/** `422 { errors: { [questionId]: code } }` as one readable message. */
function answersRejected(data: unknown): UserError | null {
  if (!isPlainObject(data) || !isPlainObject(data.errors)) return null;
  const entries = Object.entries(data.errors).map(
    ([id, code]) => `${id.slice(0, 64)}: ${String(code).slice(0, 32)}`,
  );
  const more = entries.length - MAX_LISTED_ERRORS;
  const listed = entries.slice(0, MAX_LISTED_ERRORS).join('; ');
  return new UserError(
    'INVALID_ANSWERS',
    `Answers rejected: ${listed}${more > 0 ? `; and ${more} more` : ''}`,
  );
}

export function registerFormsCommand(program: Command) {
  const forms = program
    .command('forms')
    .alias('form')
    .description('Create, publish, and read responses of forms');

  forms
    .command('create')
    .description(
      'Create a form; with --from-json, also store its definition',
    )
    .requiredOption('--title <title>', 'Form title')
    .option(
      '--from-json <file>',
      'Form definition JSON (as printed by `forms get`) to store in the new form',
    )
    .action(async function (this: Command) {
      const opts = getGlobalOpts(this);
      const local = this.opts<{ title: string; fromJson?: string }>();
      try {
        // Read before any request, so a bad file never leaves an empty
        // form behind.
        const definition =
          local.fromJson !== undefined
            ? definitionWithTitle(readDefinitionFile(local.fromJson), local.title)
            : undefined;
        const body = { title: local.title, type: 'form' };
        if (opts.dryRun) {
          const config = getConfig(opts);
          printDryRun(config, 'POST', '/documents', body);
          // The id is minted by the create, so the second preview names it.
          if (definition) {
            printDryRun(config, 'PUT', '/forms/:id/definition', definition);
          }
          return;
        }
        const fmt = parseOutputFormat(opts.format);
        const client = getClient(opts);
        const res = await createForm(client, local.title);
        if (!res.ok) return forwardUpstreamError(res, this);
        if (!definition) {
          output(res.data, fmt);
          if (!opts.quiet) {
            console.error(
              'Note: add questions in the builder or with `wafflebase forms ' +
                'set <id> --from-json <file>`, then run `wafflebase forms ' +
                'publish <id>`.',
            );
          }
          return;
        }
        const put = await putFormDefinition(client, res.data.id, definition);
        if (!put.ok) {
          // The form exists now; say so, so the caller can fix the file and
          // `forms set` it rather than creating a second form.
          console.error(
            `Note: created form ${res.data.id}, but its definition was not ` +
              'saved. Fix the file and run `wafflebase forms set`.',
          );
          return forwardUpstreamError(put, this);
        }
        output({ ...res.data, definition: put.data }, fmt);
      } catch (e) {
        outputError(e, this);
      }
    });

  forms
    .command('get <document-id>')
    .description('Print the form definition: questions, sections, theme, settings')
    .action(async function (this: Command, documentId: string) {
      const opts = getGlobalOpts(this);
      try {
        if (opts.dryRun) {
          printDryRun(
            getConfig(opts),
            'GET',
            formPath(documentId, '/definition'),
          );
          return;
        }
        const fmt = parseOutputFormat(opts.format);
        const res = await getFormDefinition(getClient(opts), documentId);
        if (!res.ok) return forwardUpstreamError(res, this);
        output(res.data, fmt);
      } catch (e) {
        outputError(e, this);
      }
    });

  forms
    .command('set <document-id>')
    .description(
      'Replace the form definition from a JSON file; respondents see it after the next publish',
    )
    .requiredOption('--from-json <file>', 'Form definition JSON')
    .action(async function (this: Command, documentId: string) {
      const opts = getGlobalOpts(this);
      const { fromJson } = this.opts<{ fromJson: string }>();
      try {
        const definition = readDefinitionFile(fromJson);
        if (opts.dryRun) {
          printDryRun(
            getConfig(opts),
            'PUT',
            formPath(documentId, '/definition'),
            definition,
          );
          return;
        }
        const fmt = parseOutputFormat(opts.format);
        const res = await putFormDefinition(
          getClient(opts),
          documentId,
          definition,
        );
        if (!res.ok) return forwardUpstreamError(res, this);
        output(res.data, fmt);
      } catch (e) {
        outputError(e, this);
      }
    });

  forms
    .command('status <document-id>')
    .description('Show publication, linked sheet, and response counts')
    .action(async function (this: Command, documentId: string) {
      const opts = getGlobalOpts(this);
      try {
        if (opts.dryRun) {
          printDryRun(getConfig(opts), 'GET', formPath(documentId));
          return;
        }
        const fmt = parseOutputFormat(opts.format);
        const res = await getFormStatus(getClient(opts), documentId);
        if (!res.ok) return forwardUpstreamError(res, this);
        output(res.data, fmt);
      } catch (e) {
        outputError(e, this);
      }
    });

  forms
    .command('publish <document-id>')
    .description(
      'Publish the current definition; respondents see it at the printed respondUrl',
    )
    .action(async function (this: Command, documentId: string) {
      const opts = getGlobalOpts(this);
      try {
        if (opts.dryRun) {
          printDryRun(
            getConfig(opts),
            'POST',
            formPath(documentId, '/publish'),
          );
          return;
        }
        const fmt = parseOutputFormat(opts.format);
        const res = await publishForm(getClient(opts), documentId);
        if (!res.ok) return forwardUpstreamError(res, this);
        output(res.data, fmt);
      } catch (e) {
        outputError(e, this);
      }
    });

  forms
    .command('link <document-id>')
    .description(
      'Link a sheet for responses; without --sheet, a new sheet is created',
    )
    .option('--sheet <sheet-id>', 'Existing sheet document to add the responses tab to')
    .action(async function (this: Command, documentId: string) {
      const opts = getGlobalOpts(this);
      const { sheet } = this.opts<{ sheet?: string }>();
      try {
        if (opts.dryRun) {
          printDryRun(
            getConfig(opts),
            'POST',
            formPath(documentId, '/link'),
            linkBody(sheet),
          );
          return;
        }
        const fmt = parseOutputFormat(opts.format);
        const res = await linkForm(getClient(opts), documentId, sheet);
        if (!res.ok) return forwardUpstreamError(res, this);
        output(res.data, fmt);
      } catch (e) {
        outputError(e, this);
      }
    });

  forms
    .command('responses <document-id>')
    .description('Read responses from the linked sheet, oldest first')
    .option('--limit <n>', 'Responses per page')
    .option('--offset <n>', 'Responses to skip')
    .action(async function (this: Command, documentId: string) {
      const opts = getGlobalOpts(this);
      const local = this.opts<{ limit?: string; offset?: string }>();
      try {
        const page = {
          limit: parseCount('--limit', local.limit, 1),
          offset: parseCount('--offset', local.offset, 0),
        };
        if (opts.dryRun) {
          printDryRun(
            getConfig(opts),
            'GET',
            formResponsesPath(documentId, page),
          );
          return;
        }
        const fmt = parseOutputFormat(opts.format);
        const res = await listFormResponses(getClient(opts), documentId, page);
        if (!res.ok) return forwardUpstreamError(res, this);
        output(responsesForFormat(res.data, fmt), fmt);
      } catch (e) {
        outputError(e, this);
      }
    });

  forms
    .command('submit <public-id>')
    .description('Submit one response to a published form')
    .requiredOption(
      '--answers <json|file>',
      'Answers as a JSON object (question id → answer) or a path to one',
    )
    .action(async function (this: Command, publicId: string) {
      const opts = getGlobalOpts(this);
      const { answers: raw } = this.opts<{ answers: string }>();
      try {
        const answers = parseAnswers(raw);
        const config = getConfig(opts);
        if (opts.dryRun) {
          printDryRunUrl(
            publicFormUrl(config, publicId, '/responses'),
            'POST',
            { answers },
          );
          return;
        }
        const fmt = parseOutputFormat(opts.format);
        const res = await submitFormResponse(config, publicId, answers);
        if (!res.ok) {
          const rejected = res.status === 422 ? answersRejected(res.data) : null;
          if (rejected) throw rejected;
          return forwardUpstreamError(res, this);
        }
        output(res.data, fmt);
      } catch (e) {
        outputError(e, this);
      }
    });
}
