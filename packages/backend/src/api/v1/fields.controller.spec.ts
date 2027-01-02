import {
  BadRequestException,
  HttpException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import yorkie, { Document as YorkieDocument } from '@yorkie-js/sdk';
import * as docsEntry from '@wafflebase/docs';
import {
  type Document as DocsDocument,
  DEFAULT_BLOCK_STYLE,
  planFill,
  type FieldList,
  type FieldState,
  type FieldValue,
  type FillOptions,
  type FillOutcome,
  type FillPlan,
} from '@wafflebase/docs';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { DocsRenderer } from '../../docs-render/docs-render.types';
import { DocumentService } from '../../document/document.service';
import { UserThrottlerGuard } from '../../notification/user-throttler.guard';
import {
  readDocsRoot,
  writeDocsRoot,
  type DocsYorkieRoot,
} from '../../yorkie/docs-tree';
import { YorkieService } from '../../yorkie/yorkie.service';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { ApiV1FieldsController } from './fields.controller';
import {
  ApiV1FillFieldsDto,
  MAX_FIELD_VALUE_ITEMS,
  MAX_FIELD_VALUE_LENGTH,
  MAX_FILL_FIELDS,
} from './fields.dto';
import { WorkspaceScopeGuard } from './workspace-scope.guard';

const LIST: FieldList = {
  version: 1,
  source: {
    name: 'Request',
    law: 'Rule 1',
    revised: '2024-09-13',
    url: 'https://example.com/form',
    checkedAt: '2026-12-31',
  },
  pages: 1,
  lines: Object.fromEntries(
    ['name', 'phone', 'rrn'].map((id) => [
      id,
      { block: id, parts: [{ gap: '' }], fontSize: 10 },
    ]),
  ),
  fields: [
    ...['name', 'phone', 'rrn'].map((id) => ({
      id,
      label: id,
      type: 'text' as const,
      required: true,
      personOnly: id === 'rrn',
      slots: [{ line: id, gap: 0 }],
    })),
    {
      id: 'signature',
      label: 'signature',
      type: 'text',
      personOnly: true,
      slots: [],
    },
  ],
};

const SECRET = 'Hong Gildong';

describe('ApiV1FieldsController', () => {
  let controller: ApiV1FieldsController;
  let doc: YorkieDocument<DocsYorkieRoot>;
  let attaches: Array<string | undefined>;
  const documentService = {
    getDocumentOrThrow: jest.fn(),
    fieldList: jest.fn(),
  };
  const renderer = { planFill: jest.fn(), exportPdf: jest.fn() };

  const texts = () =>
    readDocsRoot(doc.getRoot()).blocks.map((b) => b.inlines[0]?.text ?? '');
  const planned = (over: Partial<FillPlan> = {}): FillOutcome => ({
    ok: true,
    plan: {
      edits: [
        {
          block: 'name',
          expected: '',
          spans: [{ start: 0, end: 0, text: SECRET, fontSize: 8 }],
        },
      ],
      filled: ['name'],
      shrunk: [{ field: 'name', from: 10, to: 8 }],
      missingRequired: [],
      personOnly: [],
      pages: 1,
      ...over,
    },
  });
  const fill = (body: Partial<ApiV1FillFieldsDto> = {}) =>
    controller.fill('ws-1', 'd1', { values: { name: SECRET }, ...body });
  const failure = async (run: Promise<unknown>) => {
    const err = await run.then(
      () => {
        throw new Error('expected a failure');
      },
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(HttpException);
    return (err as HttpException).getResponse() as Record<string, unknown>;
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    documentService.getDocumentOrThrow.mockResolvedValue({
      id: 'd1',
      type: 'doc',
    });
    documentService.fieldList.mockResolvedValue(LIST);
    renderer.planFill.mockResolvedValue(planned());
    doc = new yorkie.Document<DocsYorkieRoot>(`fields-${Math.random()}`);
    doc.update((root) =>
      writeDocsRoot(root, {
        blocks: ['name', 'phone', 'rrn'].map((id) => ({
          id,
          type: 'paragraph',
          inlines: [{ text: '', style: {} }],
          style: { ...DEFAULT_BLOCK_STYLE },
        })),
      }),
    );
    attaches = [];
    const module = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot()],
      controllers: [ApiV1FieldsController],
      providers: [
        { provide: DocumentService, useValue: documentService },
        { provide: DocsRenderer, useValue: renderer },
        {
          provide: YorkieService,
          useValue: {
            withDocument: (
              _id: string,
              cb: (d: unknown) => unknown,
              opts?: { syncMode?: string },
            ) => {
              attaches.push(opts?.syncMode);
              return Promise.resolve().then(() => cb(doc));
            },
          },
        },
      ],
    })
      .overrideGuard(CombinedAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(WorkspaceScopeGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = module.get(ApiV1FieldsController);
  });

  it('mounts the v1 guards, and bounds a fill per user', () => {
    const guards = (target: object) =>
      Reflect.getMetadata('__guards__', target) as unknown[];
    expect(guards(ApiV1FieldsController)).toEqual([
      CombinedAuthGuard,
      WorkspaceScopeGuard,
      ApiKeyWriteScopeGuard,
    ]);
    const handler = Object.getOwnPropertyDescriptor(
      ApiV1FieldsController.prototype,
      'fill',
    )!.value as object;
    expect(guards(handler)).toEqual([UserThrottlerGuard]);
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBe(20);
  });

  describe('GET fields', () => {
    it('lists the fields without lines, slots or block ids', async () => {
      const result = await controller.list('ws-1', 'd1');
      expect(result.source).toEqual({
        name: 'Request',
        revised: '2024-09-13',
        url: 'https://example.com/form',
      });
      expect(result.fields.map((f: FieldState) => f.id)).toEqual([
        'name',
        'phone',
        'rrn',
        'signature',
      ]);
      expect(result.problems).toEqual([]);
      expect(documentService.getDocumentOrThrow).toHaveBeenCalledWith({
        id: 'd1',
        workspaceId: 'ws-1',
      });
      expect(attaches).toEqual(['readonly']);
    });
  });

  describe.each([
    ['GET fields', () => controller.list('ws-1', 'd1')],
    ['POST fields/fill', () => fill()],
  ])('%s refuses', (_name, call) => {
    it('a document the workspace does not have', async () => {
      documentService.getDocumentOrThrow.mockRejectedValue(
        new NotFoundException('Document not found'),
      );
      await expect(call()).rejects.toThrow(NotFoundException);
    });

    it('a type other than doc', async () => {
      documentService.getDocumentOrThrow.mockResolvedValue({ type: 'sheet' });
      await expect(call()).rejects.toThrow(BadRequestException);
      expect(attaches).toEqual([]);
    });

    it('a document without a field list', async () => {
      documentService.fieldList.mockResolvedValue(null);
      expect(await failure(call())).toMatchObject({
        statusCode: 404,
        code: 'NO_FIELD_LIST',
      });
    });

    it('a stored list that is not valid', async () => {
      documentService.fieldList.mockResolvedValue({ ...LIST, version: 2 });
      expect(await failure(call())).toMatchObject({
        statusCode: 500,
        code: 'FIELD_LIST_INVALID',
      });
      expect(attaches).toEqual([]);
    });
  });

  describe('POST fields/fill', () => {
    it('writes the plan and reports what is left, read back', async () => {
      await expect(
        fill({ clear: ['phone'], overwrite: true }),
      ).resolves.toEqual({
        filled: ['name'],
        shrunk: [{ field: 'name', from: 10, to: 8 }],
        missingRequired: ['phone'],
        personOnly: ['rrn', 'signature'],
        pages: 1,
      });
      expect(texts()).toEqual([SECRET, '', '']);
      expect(renderer.planFill).toHaveBeenCalledWith(
        expect.objectContaining({ blocks: expect.any(Array) as unknown }),
        LIST,
        { name: SECRET },
        { clear: ['phone'], overwrite: true, allowOverflow: false },
      );
      expect(attaches).toEqual(['readonly', undefined]);
    });

    it('says when none of several fields has an answer', async () => {
      documentService.fieldList.mockResolvedValue({
        ...LIST,
        fields: LIST.fields.map((f) => ({ ...f, required: false })),
        atLeastOne: [['name', 'phone']],
      });
      renderer.planFill.mockResolvedValue(planned({ edits: [] }));
      await expect(fill()).resolves.toMatchObject({
        missingOneOf: [['name', 'phone']],
      });
      await expect(controller.list('w1', 'd1')).resolves.toMatchObject({
        atLeastOne: [['name', 'phone']],
      });
      renderer.planFill.mockResolvedValue(planned());
      await expect(fill()).resolves.not.toHaveProperty('missingOneOf');
    });

    it('does not touch the document when nothing changes', async () => {
      renderer.planFill.mockResolvedValue(planned({ edits: [] }));
      await expect(fill()).resolves.toMatchObject({ filled: ['name'] });
      expect(attaches).toEqual(['readonly']);
    });

    it('reports a field that cannot be read back, not as missing', async () => {
      doc.update((root) =>
        writeDocsRoot(root, {
          blocks: readDocsRoot(doc.getRoot()).blocks.filter(
            (b) => b.id !== 'phone',
          ),
        }),
      );
      await expect(fill()).resolves.toMatchObject({
        missingRequired: [],
        problems: [{ field: 'phone', code: 'MISSING' }],
      });
    });

    it('says when an answer leaves its line unreadable', async () => {
      // The answer repeats the line's own text, so the blank has no clear end.
      const list: FieldList = {
        ...LIST,
        lines: {
          ...LIST.lines,
          name: {
            block: 'name',
            parts: [{ gap: ' ' }, '(', { gap: ' ' }, ')'],
            fontSize: 10,
          },
        },
      };
      documentService.fieldList.mockResolvedValue(list);
      doc.update((root) =>
        writeDocsRoot(root, {
          blocks: readDocsRoot(doc.getRoot()).blocks.map((b) =>
            b.id === 'name'
              ? { ...b, inlines: [{ text: ' ( )', style: {} }] }
              : b,
          ),
        }),
      );
      renderer.planFill.mockImplementation(
        (
          d: DocsDocument,
          l: FieldList,
          v: Record<string, FieldValue>,
          o: FillOptions,
        ) =>
          Promise.resolve(
            planFill(d, l, v, o, () => ({
              pages: 1,
              rowHeights: [],
              lines: new Map(),
            })),
          ),
      );
      const result = await fill({ values: { name: 'Kim (Lee)' } });
      expect(result).toMatchObject({
        filled: ['name'],
        missingRequired: ['phone'],
        problems: [{ field: 'name', code: 'UNREADABLE' }],
      });
      expect(texts()[0]).toContain('Kim (Lee)');
    });

    it('answers CHANGED_MEANWHILE and writes nothing when a line moved on', async () => {
      renderer.planFill.mockImplementation(() => {
        // Somebody types while the layout is computed.
        doc.update((root) =>
          root.content!.editByPath([0, 0, 0], [0, 0, 0], {
            type: 'text',
            value: 'typed',
          }),
        );
        return Promise.resolve(
          planned({
            edits: [
              {
                block: 'phone',
                expected: '',
                spans: [{ start: 0, end: 0, text: '010' }],
              },
              {
                block: 'name',
                expected: '',
                spans: [{ start: 0, end: 0, text: SECRET }],
              },
            ],
          }),
        );
      });
      const body = await failure(fill());
      expect(body).toMatchObject({
        statusCode: 409,
        code: 'CHANGED_MEANWHILE',
      });
      expect(JSON.stringify(body)).not.toContain(SECRET);
      expect(texts()).toEqual(['typed', '', '']);
    });

    it.each([
      [409, 'ALREADY_FILLED', ['ALREADY_FILLED']],
      [409, 'FIELD_BROKEN', ['FIELD_BROKEN', 'ALREADY_FILLED']],
      [422, 'OVERFLOW', ['ALREADY_FILLED', 'OVERFLOW']],
      [422, 'PERSON_ONLY', ['PERSON_ONLY']],
    ])('answers %i %s for %j', async (statusCode, code, codes) => {
      const errors = codes.map((c) => ({ field: 'name', code: c, message: c }));
      renderer.planFill.mockResolvedValue({ ok: false, errors });
      const body = await failure(fill());
      expect(body).toMatchObject({ statusCode, code, errors });
      expect(body.message).toContain('Nothing was written');
      expect(attaches).toEqual(['readonly']);
    });

    it('has no way to fill what only the person may write', async () => {
      // The real engine, as a server loads it.
      expect(
        Object.keys(docsEntry).filter((name) => /person/i.test(name)),
      ).toEqual([]);
      const layout = { pages: 1, rowHeights: [], lines: new Map() };
      renderer.planFill.mockImplementation(
        (
          d: DocsDocument,
          list: FieldList,
          values: Record<string, FieldValue>,
          options: FillOptions,
        ) => Promise.resolve(planFill(d, list, values, options, () => layout)),
      );
      const body = await failure(
        fill({
          values: { rrn: '900101-1234567' },
          overwrite: true,
          byPerson: true,
          personOnly: true,
        } as Partial<ApiV1FillFieldsDto>),
      );
      expect(body).toMatchObject({ statusCode: 422, code: 'PERSON_ONLY' });
      expect(JSON.stringify(body)).not.toContain('900101');
      expect(renderer.planFill).toHaveBeenCalledWith(
        expect.anything(),
        LIST,
        expect.anything(),
        { clear: [], overwrite: true, allowOverflow: false },
      );
      expect(texts()).toEqual(['', '', '']);
    });

    it.each<[string, unknown]>([
      ['a number', 7],
      ['null', null],
      ['a mixed list', [SECRET, { a: 'b' }]],
      ['a row with a number', [{ name: SECRET, qty: 2 }]],
      ['a nested list', [[SECRET]]],
      ['a long text', SECRET.repeat(MAX_FIELD_VALUE_LENGTH)],
      [
        'a wide row',
        [
          Object.fromEntries(
            Array.from({ length: MAX_FIELD_VALUE_ITEMS + 1 }, (_, i) => [
              `c${i}`,
              SECRET,
            ]),
          ),
        ],
      ],
      ['a long list', Array(MAX_FIELD_VALUE_ITEMS + 1).fill(SECRET)],
    ])('names the field of %s, not the value', async (_name, value) => {
      const body = await failure(fill({ values: { name: value } }));
      expect(body).toMatchObject({
        statusCode: 422,
        code: 'BAD_VALUE',
        errors: [{ field: 'name', code: 'BAD_VALUE' }],
      });
      expect(JSON.stringify(body)).not.toContain(SECRET);
      expect(renderer.planFill).not.toHaveBeenCalled();
    });

    it('does not repeat a key that is no field id', async () => {
      const body = await failure(fill({ values: { [`${SECRET} !`]: 7 } }));
      expect(body).toMatchObject({ errors: [{ field: '?' }] });
      expect(JSON.stringify(body)).not.toContain(SECRET);
    });

    it('takes a limited number of fields', async () => {
      const values = Object.fromEntries(
        Array.from({ length: MAX_FILL_FIELDS + 1 }, (_, i) => [`f${i}`, 'x']),
      );
      await expect(fill({ values })).rejects.toThrow(BadRequestException);
      expect(renderer.planFill).not.toHaveBeenCalled();
    });

    it('needs something to do', async () => {
      await expect(fill({ values: {} })).rejects.toThrow(BadRequestException);
      await expect(
        fill({ values: {}, clear: ['phone'] }),
      ).resolves.toBeDefined();
    });
  });

  describe('the request body', () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    const parse = (body: unknown) =>
      pipe.transform(body, {
        type: 'body',
        metatype: ApiV1FillFieldsDto,
      }) as Promise<ApiV1FillFieldsDto>;

    it('keeps every value shape as sent', async () => {
      const values = {
        name: SECRET,
        how: ['a', 'b'],
        items: [{ name: 'desk', qty: '2' }],
      };
      const body = await parse({ values, clear: ['x'], allowOverflow: true });
      expect(JSON.parse(JSON.stringify(body))).toEqual({
        values,
        clear: ['x'],
        allowOverflow: true,
      });
    });

    it.each([
      [{}],
      [{ values: SECRET }],
      [{ values: [SECRET] }],
      [{ values: {}, clear: 'x' }],
      [{ values: {}, overwrite: SECRET }],
      [{ name: SECRET, values: {} }],
    ])('refuses %j without repeating a value', async (body) => {
      const response = await failure(parse(body));
      expect(JSON.stringify(response)).not.toContain(SECRET);
    });
  });
});
