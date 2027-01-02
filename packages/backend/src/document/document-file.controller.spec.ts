import {
  BadRequestException,
  ForbiddenException,
  GoneException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { DocumentFileController } from './document-file.controller';

function makeRes() {
  const headers: Record<string, string> = {};
  return {
    headers,
    setHeader: (k: string, v: string) => {
      headers[k] = v;
    },
    end: jest.fn(),
  };
}

const memberReq = { user: { id: '1' } } as never;
const anonReq = { user: undefined } as never;

function makeController(overrides: {
  documentService?: object;
  workspaceService?: object;
  shareLinkService?: object;
  fileService?: object;
}) {
  const documentService = overrides.documentService ?? {
    document: jest.fn().mockResolvedValue(null),
  };
  const workspaceService = overrides.workspaceService ?? {
    assertMember: jest.fn().mockResolvedValue({}),
  };
  const shareLinkService = overrides.shareLinkService ?? {
    findByToken: jest.fn(),
  };
  const fileService = overrides.fileService ?? { getObject: jest.fn() };
  return new DocumentFileController(
    documentService as never,
    workspaceService as never,
    shareLinkService as never,
    fileService as never,
  );
}

describe('DocumentFileController.getDocumentFile', () => {
  it('404s when the document does not exist', async () => {
    const ctrl = makeController({
      documentService: { document: jest.fn().mockResolvedValue(null) },
    });
    await expect(
      ctrl.getDocumentFile('d1', undefined, memberReq, makeRes() as never),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('404s when the document has no fileId', async () => {
    const documentService = {
      document: jest.fn().mockResolvedValue({
        id: 'd1',
        workspaceId: 'w1',
        type: 'pdf',
        fileId: null,
      }),
    };
    const fileService = { getObject: jest.fn() };
    const ctrl = makeController({ documentService, fileService });
    await expect(
      ctrl.getDocumentFile('d1', undefined, memberReq, makeRes() as never),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(fileService.getObject).not.toHaveBeenCalled();
  });

  it('rejects a non-member with no token before touching storage', async () => {
    const documentService = {
      document: jest.fn().mockResolvedValue({
        id: 'd1',
        workspaceId: 'w1',
        type: 'pdf',
        fileId: 'f.pdf',
      }),
    };
    const workspaceService = {
      assertMember: jest.fn().mockRejectedValue(new ForbiddenException()),
    };
    const fileService = { getObject: jest.fn() };
    const ctrl = makeController({
      documentService,
      workspaceService,
      fileService,
    });
    await expect(
      ctrl.getDocumentFile('d1', undefined, memberReq, makeRes() as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(fileService.getObject).not.toHaveBeenCalled();
  });

  it('rejects an anonymous request with no token', async () => {
    const documentService = {
      document: jest.fn().mockResolvedValue({
        id: 'd1',
        workspaceId: 'w1',
        type: 'pdf',
        fileId: 'f.pdf',
      }),
    };
    const fileService = { getObject: jest.fn() };
    const ctrl = makeController({ documentService, fileService });
    await expect(
      ctrl.getDocumentFile('d1', undefined, anonReq, makeRes() as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(fileService.getObject).not.toHaveBeenCalled();
  });

  it('propagates GoneException for an expired share token', async () => {
    const documentService = {
      document: jest.fn().mockResolvedValue({
        id: 'd1',
        workspaceId: 'w1',
        type: 'pdf',
        fileId: 'f.pdf',
      }),
    };
    const shareLinkService = {
      findByToken: jest.fn().mockRejectedValue(new GoneException()),
    };
    const ctrl = makeController({ documentService, shareLinkService });
    await expect(
      ctrl.getDocumentFile('d1', 'expired-token', anonReq, makeRes() as never),
    ).rejects.toBeInstanceOf(GoneException);
  });

  it('rejects a valid token scoped to a different document', async () => {
    const documentService = {
      document: jest.fn().mockResolvedValue({
        id: 'd1',
        workspaceId: 'w1',
        type: 'pdf',
        fileId: 'f.pdf',
      }),
    };
    const shareLinkService = {
      findByToken: jest.fn().mockResolvedValue({ documentId: 'other-doc' }),
    };
    const ctrl = makeController({ documentService, shareLinkService });
    await expect(
      ctrl.getDocumentFile('d1', 'valid-token', anonReq, makeRes() as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('streams the blob with a private cache header for a member', async () => {
    const documentService = {
      document: jest.fn().mockResolvedValue({
        id: 'd1',
        workspaceId: 'w1',
        type: 'pdf',
        fileId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.pdf',
      }),
    };
    const fileService = {
      getObject: jest.fn().mockResolvedValue({
        body: new Uint8Array([1, 2, 3]),
        contentType: 'application/pdf',
      }),
    };
    const ctrl = makeController({ documentService, fileService });
    const res = makeRes();
    await ctrl.getDocumentFile('d1', undefined, memberReq, res as never);
    expect(res.headers['Content-Type']).toBe('application/pdf');
    expect(res.headers['Cache-Control']).toContain('private');
    expect(res.headers['X-Content-Type-Options']).toBe('nosniff');
    expect(res.end).toHaveBeenCalled();
  });

  it('streams the blob for an anonymous request with a valid matching token', async () => {
    const documentService = {
      document: jest.fn().mockResolvedValue({
        id: 'd1',
        workspaceId: 'w1',
        type: 'pdf',
        fileId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.pdf',
      }),
    };
    const shareLinkService = {
      findByToken: jest.fn().mockResolvedValue({ documentId: 'd1' }),
    };
    const fileService = {
      getObject: jest.fn().mockResolvedValue({
        body: new Uint8Array([1, 2, 3]),
        contentType: 'application/pdf',
      }),
    };
    const ctrl = makeController({
      documentService,
      shareLinkService,
      fileService,
    });
    const res = makeRes();
    await ctrl.getDocumentFile('d1', 'valid-token', anonReq, res as never);
    expect(res.headers['Content-Type']).toBe('application/pdf');
    expect(res.end).toHaveBeenCalled();
  });

  it('serves a `file` document as an opaque attachment even when storage claims html', async () => {
    // The central claim of this branch, proven at the wiring level: the
    // response Content-Type is derived from the document's own `type`, never
    // echoed from whatever content type is sitting in storage. Every other
    // test here uses type 'pdf' with a stored 'application/pdf', which would
    // pass identically whether the controller echoed storage or derived the
    // type — this case is the one that actually distinguishes them.
    const documentService = {
      document: jest.fn().mockResolvedValue({
        id: 'd1',
        workspaceId: 'w1',
        type: 'file',
        title: 'report',
        fileId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.zip',
      }),
    };
    const fileService = {
      getObject: jest.fn().mockResolvedValue({
        body: new Uint8Array([1, 2, 3]),
        contentType: 'text/html',
      }),
    };
    const ctrl = makeController({ documentService, fileService });
    const res = makeRes();
    await ctrl.getDocumentFile('d1', undefined, memberReq, res as never);
    expect(res.headers['Content-Type']).toBe('application/octet-stream');
    expect(res.headers['Content-Disposition']).toMatch(/^attachment/);
    expect(res.headers['Content-Disposition']).toContain('report.zip');
    expect(res.end).toHaveBeenCalled();
  });
});

describe('DocumentFileController.getDocumentThumbnail', () => {
  const SM_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1.webp';
  const LG_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2.png';
  const withThumbnail = {
    id: 'd1',
    workspaceId: 'w1',
    type: 'doc',
    fileId: null,
    thumbnailSmId: SM_ID,
    thumbnailLgId: LG_ID,
  };
  const stored = () => ({
    getObject: jest.fn().mockResolvedValue({
      body: new Uint8Array([1, 2, 3]),
      // Never echoed: the type comes from the id the server minted.
      contentType: 'text/html',
    }),
  });

  it('serves the sm rendition with an immutable private cache header', async () => {
    const fileService = stored();
    const ctrl = makeController({
      documentService: { document: jest.fn().mockResolvedValue(withThumbnail) },
      fileService,
    });
    const res = makeRes();
    await ctrl.getDocumentThumbnail(
      'd1',
      'sm',
      undefined,
      memberReq,
      res as never,
    );
    expect(fileService.getObject).toHaveBeenCalledWith(SM_ID);
    expect(res.headers['Content-Type']).toBe('image/webp');
    expect(res.headers['Cache-Control']).toBe(
      'private, max-age=31536000, immutable',
    );
    expect(res.headers['X-Content-Type-Options']).toBe('nosniff');
    expect(res.end).toHaveBeenCalled();
  });

  it('serves the lg rendition when asked', async () => {
    const fileService = stored();
    const ctrl = makeController({
      documentService: { document: jest.fn().mockResolvedValue(withThumbnail) },
      fileService,
    });
    const res = makeRes();
    await ctrl.getDocumentThumbnail(
      'd1',
      'lg',
      undefined,
      memberReq,
      res as never,
    );
    expect(fileService.getObject).toHaveBeenCalledWith(LG_ID);
    expect(res.headers['Content-Type']).toBe('image/png');
  });

  it('404s when the document has no thumbnail', async () => {
    const fileService = stored();
    const ctrl = makeController({
      documentService: {
        document: jest.fn().mockResolvedValue({
          ...withThumbnail,
          thumbnailSmId: null,
          thumbnailLgId: null,
        }),
      },
      fileService,
    });
    await expect(
      ctrl.getDocumentThumbnail(
        'd1',
        'sm',
        undefined,
        memberReq,
        makeRes() as never,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(fileService.getObject).not.toHaveBeenCalled();
  });

  it('404s when the document does not exist', async () => {
    const ctrl = makeController({});
    await expect(
      ctrl.getDocumentThumbnail(
        'd1',
        'sm',
        undefined,
        memberReq,
        makeRes() as never,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects an unknown size', async () => {
    const ctrl = makeController({
      documentService: { document: jest.fn().mockResolvedValue(withThumbnail) },
    });
    await expect(
      ctrl.getDocumentThumbnail(
        'd1',
        'xl',
        undefined,
        memberReq,
        makeRes() as never,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a non-member with no token before touching storage', async () => {
    const fileService = stored();
    const ctrl = makeController({
      documentService: { document: jest.fn().mockResolvedValue(withThumbnail) },
      workspaceService: {
        assertMember: jest.fn().mockRejectedValue(new ForbiddenException()),
      },
      fileService,
    });
    await expect(
      ctrl.getDocumentThumbnail(
        'd1',
        'sm',
        undefined,
        memberReq,
        makeRes() as never,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(fileService.getObject).not.toHaveBeenCalled();
  });

  it('serves an anonymous request with a share token for this document', async () => {
    const fileService = stored();
    const ctrl = makeController({
      documentService: { document: jest.fn().mockResolvedValue(withThumbnail) },
      shareLinkService: {
        findByToken: jest.fn().mockResolvedValue({ documentId: 'd1' }),
      },
      fileService,
    });
    const res = makeRes();
    await ctrl.getDocumentThumbnail(
      'd1',
      'sm',
      'valid-token',
      anonReq,
      res as never,
    );
    expect(res.end).toHaveBeenCalled();
  });

  it('rejects a share token scoped to a different document', async () => {
    const ctrl = makeController({
      documentService: { document: jest.fn().mockResolvedValue(withThumbnail) },
      shareLinkService: {
        findByToken: jest.fn().mockResolvedValue({ documentId: 'other' }),
      },
      fileService: stored(),
    });
    await expect(
      ctrl.getDocumentThumbnail(
        'd1',
        'sm',
        'valid-token',
        anonReq,
        makeRes() as never,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('DocumentFileController.getFieldList', () => {
  const LIST = {
    version: 1,
    source: {
      name: 'Request',
      law: 'Rule 1',
      revised: '2024-09-13',
      url: 'https://example.com/form',
      checkedAt: '2026-12-31',
    },
    pages: 1,
    lines: { name: { block: 'b', parts: [{ gap: '' }], fontSize: 10 } },
    fields: [
      {
        id: 'name',
        label: 'Name',
        type: 'text',
        help: 'As on your ID',
        slots: [{ line: 'name', gap: 0 }],
      },
    ],
  };
  const open = (type: string, stored: unknown, over = {}) => {
    const documentService = {
      document: jest
        .fn()
        .mockResolvedValue({ id: 'd1', workspaceId: 'w', type }),
      fieldList: jest.fn().mockResolvedValue(stored),
    };
    return {
      documentService,
      ctrl: makeController({ documentService, ...over }),
    };
  };

  it('gives a member the list, slots and help included', async () => {
    const { ctrl } = open('doc', LIST);
    expect(await ctrl.getFieldList('d1', undefined, memberReq)).toEqual({
      fieldList: LIST,
    });
  });

  it('gives it to a share link of this document only', async () => {
    const shareLinkService = {
      findByToken: jest.fn((token: string) =>
        Promise.resolve({ documentId: token === 'good' ? 'd1' : 'd2' }),
      ),
    };
    const { ctrl } = open('doc', LIST, { shareLinkService });
    expect(await ctrl.getFieldList('d1', 'good', anonReq)).toEqual({
      fieldList: LIST,
    });
    await expect(
      ctrl.getFieldList('d1', 'other', anonReq),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a caller without a session or a token, and one who is no member', async () => {
    const workspaceService = {
      assertMember: jest.fn().mockRejectedValue(new ForbiddenException()),
    };
    const { ctrl, documentService } = open('doc', LIST, { workspaceService });
    await expect(
      ctrl.getFieldList('d1', undefined, anonReq),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      ctrl.getFieldList('d1', undefined, memberReq),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(documentService.fieldList).not.toHaveBeenCalled();
  });

  it('answers null for a document that is no form', async () => {
    for (const [type, stored] of [
      ['doc', null],
      ['sheet', LIST],
    ] as const) {
      const { ctrl } = open(type, stored);
      expect(await ctrl.getFieldList('d1', undefined, memberReq)).toEqual({
        fieldList: null,
      });
    }
  });

  it('fails for a list that is not valid, which is a form all the same', async () => {
    const silent = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const { ctrl } = open('doc', { version: 2 });
    await expect(
      ctrl.getFieldList('d1', undefined, memberReq),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(silent).toHaveBeenCalledTimes(1);
    silent.mockRestore();
  });

  it('answers 404 for a document that is not there', async () => {
    const ctrl = makeController({
      documentService: { document: jest.fn().mockResolvedValue(null) },
    });
    await expect(
      ctrl.getFieldList('d1', undefined, memberReq),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
