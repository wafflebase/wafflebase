import {
  BadRequestException,
  NotFoundException,
  type ArgumentsHost,
} from '@nestjs/common';
import {
  DocsRenderErrorFilter,
  rendererBusy,
} from '../../docs-render/docs-render.errors';
import { UserThrottlerGuard } from '../../notification/user-throttler.guard';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { ApiV1DocsExportController } from './docs-export.controller';
import { WorkspaceScopeGuard } from './workspace-scope.guard';

const row = { id: 'd1', title: 'T', type: 'doc', workspaceId: 'ws-1' };
const req = { user: { id: 7 } } as never;

function harness(
  document: object | Error = row,
  fieldList: object | null = null,
) {
  const documents = {
    getDocumentOrThrow: jest.fn(() =>
      document instanceof Error
        ? Promise.reject(document)
        : Promise.resolve(document),
    ),
    fieldList: jest.fn().mockResolvedValue(fieldList),
  };
  const exports = {
    render: jest.fn().mockResolvedValue({
      doc: { blocks: [] },
      bytes: new Uint8Array(),
      pages: 2,
      problems: ['1 image(s) could not be read.'],
    }),
  };
  const links = {
    create: jest.fn().mockResolvedValue({
      url: 'https://api.example.com/exports/pdf/t',
      expiresAt: new Date('2026-12-31T00:15:00Z'),
    }),
  };
  const controller = new ApiV1DocsExportController(
    documents as never,
    exports as never,
    links as never,
  );
  return { controller, documents, exports, links };
}

describe('ApiV1DocsExportController', () => {
  it('is a write, limited per user', () => {
    expect(
      Reflect.getMetadata('__guards__', ApiV1DocsExportController),
    ).toEqual(
      expect.arrayContaining([
        CombinedAuthGuard,
        WorkspaceScopeGuard,
        ApiKeyWriteScopeGuard,
      ]),
    );
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const handler = ApiV1DocsExportController.prototype.pdf;
    expect(Reflect.getMetadata('__guards__', handler)).toEqual([
      UserThrottlerGuard,
    ]);
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBe(20);
  });

  it('renders once and answers with a link of the caller', async () => {
    const { controller, documents, exports, links } = harness();
    await expect(controller.pdf('ws-1', 'd1', req)).resolves.toEqual({
      url: 'https://api.example.com/exports/pdf/t',
      expiresAt: '2026-12-31T00:15:00.000Z',
      pages: 2,
      expectedPages: null,
      missingRequired: [],
      personOnly: [],
      problems: ['1 image(s) could not be read.'],
    });
    expect(documents.getDocumentOrThrow).toHaveBeenCalledWith({
      id: 'd1',
      workspaceId: 'ws-1',
    });
    expect(exports.render).toHaveBeenCalledTimes(1);
    expect(links.create).toHaveBeenCalledWith(row, 7);
  });

  it('says what a form still needs, from the list stored with it', async () => {
    const { controller, documents } = harness(row, {
      version: 1,
      source: {
        name: 'Form',
        law: 'Rule 1',
        revised: '2026-01-02',
        url: 'https://example.com/form',
        checkedAt: '2026-12-31',
      },
      pages: 1,
      lines: { name: { block: 'b1', parts: [{ gap: '' }], fontSize: 10 } },
      fields: [
        {
          id: 'name',
          label: 'Name',
          type: 'text',
          required: true,
          slots: [{ line: 'name', gap: 0 }],
        },
        {
          id: 'sign',
          label: 'Sign',
          type: 'text',
          personOnly: true,
          slots: [],
        },
      ],
    });
    const result = await controller.pdf('ws-1', 'd1', req);
    expect(documents.fieldList).toHaveBeenCalledWith('d1');
    expect(result).toMatchObject({ expectedPages: 1, personOnly: ['sign'] });
    // The document has no such paragraph, so nobody knows what is in it.
    expect(result.missingRequired).toEqual([]);
    expect(result.problems.join()).toContain('name');
  });

  it('makes no link for another type, a missing document or a failed render', async () => {
    const sheet = harness({ ...row, type: 'sheet' });
    await expect(sheet.controller.pdf('ws-1', 'd1', req)).rejects.toThrow(
      BadRequestException,
    );
    expect(sheet.exports.render).not.toHaveBeenCalled();

    const gone = harness(new NotFoundException());
    await expect(gone.controller.pdf('ws-1', 'd1', req)).rejects.toThrow(
      NotFoundException,
    );

    const busy = harness();
    busy.exports.render.mockRejectedValue(rendererBusy());
    await expect(busy.controller.pdf('ws-1', 'd1', req)).rejects.toMatchObject({
      code: 'RENDERER_BUSY',
    });
    expect(busy.links.create).not.toHaveBeenCalled();
  });

  it('answers a busy renderer with 503 and Retry-After', () => {
    const res = {
      setHeader: jest.fn(),
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    new DocsRenderErrorFilter().catch(rendererBusy(), {
      switchToHttp: () => ({ getResponse: () => res }),
    } as unknown as ArgumentsHost);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', 5);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'RENDERER_BUSY' }),
    );
  });
});
