import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  Param,
  Post,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  missingOneOf,
  parseFieldList,
  readFieldStates,
} from '@wafflebase/docs';
import type {
  Document as DocsDocument,
  FieldList,
  FieldProblem,
  FieldState,
  FieldValue,
  FillError,
  FillErrorCode,
  FillPlan,
} from '@wafflebase/docs';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { DocsRenderErrorFilter } from '../../docs-render/docs-render.errors';
import { DocsRenderer } from '../../docs-render/docs-render.types';
import { DocumentService } from '../../document/document.service';
import { UserThrottlerGuard } from '../../notification/user-throttler.guard';
import { readDocsRoot, type DocsYorkieRoot } from '../../yorkie/docs-tree';
import {
  DocsTextChangedError,
  fillDocsFields,
} from '../../yorkie/docs-tree-edit';
import { YORKIE_DOC_KEY_PREFIXES } from '../../yorkie/yorkie-doc-key';
import { YorkieService } from '../../yorkie/yorkie.service';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import {
  ApiV1FillFieldsDto,
  MAX_FIELD_VALUE_ITEMS,
  MAX_FIELD_VALUE_LENGTH,
  MAX_FILL_FIELDS,
} from './fields.dto';
import { WorkspaceScopeGuard } from './workspace-scope.guard';

const DOC_KEY_PREFIX = YORKIE_DOC_KEY_PREFIXES.doc;

/** A fill lays the document out twice or more, so it is bounded per user. */
const FILL_THROTTLE = { default: { ttl: 60_000, limit: 20 } };

/** The document is in the way, not the request: read it again, then retry. */
const CONFLICT_CODES: ReadonlySet<FillErrorCode> = new Set<FillErrorCode>([
  'ALREADY_FILLED',
  'FIELD_BROKEN',
]);

export interface FieldsResponse {
  source: { name: string; revised: string; url: string };
  fields: FieldState[];
  /** Groups of field ids that need one answer each; absent without any. */
  atLeastOne?: string[][];
  problems: FieldProblem[];
}

export type FillResponse = Pick<
  FillPlan,
  | 'filled'
  | 'shrunk'
  | 'missingRequired'
  | 'missingOneOf'
  | 'personOnly'
  | 'pages'
> & {
  /** Fields that cannot be read back; absent when there is none. */
  problems?: FieldProblem[];
};

/**
 * The blanks of a fillable form
 * (docs/design/docs/docs-fillable-forms.md): what they are, and answers
 * written into them. Only documents with a field list have any; everything
 * else answers 404 `NO_FIELD_LIST`.
 *
 * Answers are personal data. Errors and logs here name fields, never values.
 *
 * - `GET fields` → `{ source, fields, atLeastOne?, problems }`.
 * - `POST fields/fill` → 200 `{ filled, shrunk, missingRequired,
 *   missingOneOf?, personOnly, pages, problems? }`. All or nothing: any 4xx means nothing was written,
 *   and the body is `{ code, message, errors: [{ field, code, message }] }`
 *   with 409 when the document is in the way and 422 when an answer is.
 */
@Controller('api/v1/workspaces/:workspaceId/documents/:documentId/fields')
@UseGuards(CombinedAuthGuard, WorkspaceScopeGuard, ApiKeyWriteScopeGuard)
@UseFilters(DocsRenderErrorFilter)
export class ApiV1FieldsController {
  private readonly logger = new Logger(ApiV1FieldsController.name);

  constructor(
    private readonly documentService: DocumentService,
    private readonly yorkieService: YorkieService,
    private readonly renderer: DocsRenderer,
  ) {}

  @Get()
  async list(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
  ): Promise<FieldsResponse> {
    const list = await this.fieldList(workspaceId, documentId);
    const { fields, problems } = readFieldStates(
      await this.read(documentId),
      list,
    );
    const { name, revised, url } = list.source;
    return {
      source: { name, revised, url },
      fields,
      ...(list.atLeastOne ? { atLeastOne: list.atLeastOne } : {}),
      problems,
    };
  }

  @Post('fill')
  @HttpCode(200)
  @UseGuards(UserThrottlerGuard)
  @Throttle(FILL_THROTTLE)
  async fill(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Body() body: ApiV1FillFieldsDto,
  ): Promise<FillResponse> {
    const values = fieldValues(body.values);
    const clear = body.clear ?? [];
    if (Object.keys(values).length === 0 && clear.length === 0) {
      throw new BadRequestException("Pass at least one of 'values' or 'clear'");
    }
    const list = await this.fieldList(workspaceId, documentId);
    const doc = await this.read(documentId);
    const outcome = await this.renderer.planFill(doc, list, values, {
      clear,
      overwrite: body.overwrite === true,
      allowOverflow: body.allowOverflow === true,
    });
    if (!outcome.ok) throw fillError(outcome.errors);

    const { edits, filled, shrunk, pages } = outcome.plan;
    // Every answer may be there already; then there is nothing to write.
    const after = edits.length > 0 ? await this.write(documentId, edits) : doc;
    const { fields, problems } = readFieldStates(after, list);
    const unreadable = new Set(problems.map((p) => p.field));
    return {
      filled,
      shrunk,
      missingRequired: fields
        .filter(
          (f) =>
            f.required &&
            !f.personOnly &&
            !unreadable.has(f.id) &&
            !f.value?.length,
        )
        .map((f) => f.id),
      ...missingOneOf(list, { fields, problems }),
      personOnly: fields
        .filter((f) => f.personOnly && f.filled !== true)
        .map((f) => f.id),
      pages,
      ...(problems.length > 0 ? { problems } : {}),
    };
  }

  /** The document's field list, once it is a live `doc` of this workspace. */
  private async fieldList(
    workspaceId: string,
    documentId: string,
  ): Promise<FieldList> {
    const meta = await this.documentService.getDocumentOrThrow({
      id: documentId,
      workspaceId,
    });
    if (meta.type !== 'doc') {
      throw new BadRequestException(
        `fields supports 'doc' documents only; this document is '${meta.type}'`,
      );
    }
    const stored = await this.documentService.fieldList(documentId);
    if (stored === null) {
      throw new NotFoundException({
        statusCode: HttpStatus.NOT_FOUND,
        code: 'NO_FIELD_LIST',
        message: 'This document has no field list',
      });
    }
    try {
      return parseFieldList(stored);
    } catch (e) {
      // The list holds no answers, so its error is safe to log.
      this.logger.error(`invalid field list on ${documentId}: ${e}`);
      throw new InternalServerErrorException({
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        code: 'FIELD_LIST_INVALID',
        message: 'The field list stored with this document is not valid',
      });
    }
  }

  private read(documentId: string): Promise<DocsDocument> {
    return this.yorkieService.withDocument<DocsDocument, DocsYorkieRoot>(
      documentId,
      (doc) => readDocsRoot(doc.getRoot()),
      { docKeyPrefix: DOC_KEY_PREFIX, syncMode: 'readonly' },
    );
  }

  /** One change, so collaborators see and undo the fill as a whole. */
  private async write(
    documentId: string,
    edits: FillPlan['edits'],
  ): Promise<DocsDocument> {
    try {
      return await this.yorkieService.withDocument<
        DocsDocument,
        DocsYorkieRoot
      >(
        documentId,
        (doc) => {
          doc.update((root) => {
            fillDocsFields(root as unknown as DocsYorkieRoot, edits);
          });
          return readDocsRoot(doc.getRoot());
        },
        { docKeyPrefix: DOC_KEY_PREFIX },
      );
    } catch (e) {
      if (!(e instanceof DocsTextChangedError)) throw e;
      throw fieldsException(
        HttpStatus.CONFLICT,
        'CHANGED_MEANWHILE',
        'Someone edited one of these lines meanwhile. Nothing was written; ' +
          'read the fields again and retry',
      );
    }
  }
}

function fieldsException(
  status: HttpStatus,
  code: string,
  message: string,
  errors: FillError[] = [],
): HttpException {
  return new HttpException(
    { statusCode: status, code, message, errors },
    status,
  );
}

/**
 * The plan's errors as one response. A wrong answer has to be fixed whatever
 * the document holds, so it decides the status and `code` over a conflict.
 */
function fillError(errors: FillError[]): HttpException {
  const wrong = errors.find((e) => !CONFLICT_CODES.has(e.code));
  return fieldsException(
    wrong ? HttpStatus.UNPROCESSABLE_ENTITY : HttpStatus.CONFLICT,
    (wrong ?? errors[0]).code,
    'Nothing was written. ' +
      errors.map((e) => `${e.field} (${e.code}): ${e.message}`).join('; '),
    errors,
  );
}

/** The request's `values`, refused with 422 naming the field of a bad shape. */
function fieldValues(raw: Record<string, unknown>): Record<string, FieldValue> {
  const entries = Object.entries(raw);
  if (entries.length > MAX_FILL_FIELDS) {
    throw new BadRequestException(
      `At most ${MAX_FILL_FIELDS} fields may be filled per request`,
    );
  }
  const errors = entries
    .filter(([, value]) => !isFieldValue(value))
    .map(
      ([field]): FillError => ({
        // The caller chose this text, so only an id's shape is repeated.
        field: /^[A-Za-z0-9_-]{1,64}$/.test(field) ? field : '?',
        code: 'BAD_VALUE',
        message:
          'must be a string, a list of strings, or a list of rows whose ' +
          `cells are strings; at most ${MAX_FIELD_VALUE_LENGTH} characters ` +
          `each and ${MAX_FIELD_VALUE_ITEMS} items`,
      }),
    );
  if (errors.length > 0) throw fillError(errors);
  return raw as Record<string, FieldValue>;
}

function isFieldValue(value: unknown): value is FieldValue {
  if (isText(value)) return true;
  if (!Array.isArray(value) || value.length > MAX_FIELD_VALUE_ITEMS) {
    return false;
  }
  return value.every(isText) || value.every(isRow);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_FIELD_VALUE_LENGTH;
}

function isRow(value: unknown): value is Record<string, string> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length <= MAX_FIELD_VALUE_ITEMS &&
    Object.values(value).every(isText)
  );
}
