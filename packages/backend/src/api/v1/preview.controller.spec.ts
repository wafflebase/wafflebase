import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { MemSlidesStore } from '@wafflebase/slides';
import { ApiV1PreviewController } from './preview.controller';
import * as rasterizer from '../../mcp/preview/rasterizer';
import { UserThrottlerGuard } from '../../notification/user-throttler.guard';

const WS = 'ws-1';
const DOC = 'doc-1';
const IMG = '0b0e8a52-3c1f-4c8e-9a51-6f2d7c1e9b10.png';

function slidesRoot() {
  const store = new MemSlidesStore();
  store.batch(() => {
    store.addSlide('title-body');
    store.addSlide('title-body');
  });
  return store.read() as unknown as Record<string, unknown>;
}

function harness(type: string, root: Record<string, unknown>) {
  const withDocument = jest.fn(
    (
      _id: string,
      cb: (d: { getRoot: () => unknown }) => unknown,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _options?: unknown,
    ) => Promise.resolve(cb({ getRoot: () => root })),
  );
  const documentService = {
    getDocumentOrThrow: jest.fn().mockResolvedValue({
      id: DOC,
      workspaceId: WS,
      type,
      updatedAt: new Date('2026-12-20T10:00:00Z'),
    }),
  };
  const imageService = {
    getObject: jest.fn().mockResolvedValue({
      body: new Uint8Array([137, 80, 78, 71]),
      contentType: 'image/png',
    }),
  };
  const controller = new ApiV1PreviewController(
    documentService as never,
    { withDocument } as never,
    imageService as never,
  );
  return { controller, withDocument, documentService, imageService };
}

describe('ApiV1PreviewController', () => {
  it('rate-limits the preview route per caller', () => {
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const handler = ApiV1PreviewController.prototype.preview;
    expect(Reflect.getMetadata('__guards__', handler)).toContain(
      UserThrottlerGuard,
    );
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBe(30);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBe(60_000);
  });

  it('renders a slide from the deck’s own Yorkie document, read-only', async () => {
    const { controller, withDocument } = harness('slides', slidesRoot());
    const res = await controller.preview(
      WS,
      DOC,
      '2',
      undefined,
      undefined,
      '640',
      'svg',
    );
    expect(withDocument.mock.calls[0][2]).toMatchObject({
      docKeyPrefix: 'slides-',
      syncMode: 'readonly',
    });
    expect(res).toMatchObject({
      documentId: DOC,
      documentUpdatedAt: '2026-12-20T10:00:00.000Z',
      type: 'slides',
      format: 'svg',
      mimeType: 'image/svg+xml',
      width: 640,
      height: 360,
      approximate: true,
      target: { kind: 'slide', slide: 2, slideCount: 2 },
    });
    expect(res.svg).toMatch(/^<svg /);
  });

  it('answers 404 for a slide or page the document does not have', async () => {
    const { controller } = harness('slides', slidesRoot());
    await expect(
      controller.preview(WS, DOC, '7', undefined, undefined, undefined, 'svg'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses a document type it cannot render, before opening Yorkie', async () => {
    const { controller, withDocument } = harness('sheet', {});
    await expect(controller.preview(WS, DOC)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(withDocument).not.toHaveBeenCalled();
  });

  it.each([
    ['format', { format: 'gif' }],
    ['page', { page: '0' }],
    ['width', { width: 'wide' }],
    ['region', { region: '1,2,3' }],
    ['region size', { region: '0,0,0,10' }],
  ])('rejects a bad %s', async (_label, q: Record<string, string>) => {
    const { controller } = harness('board', { elements: [] });
    await expect(
      controller.preview(WS, DOC, q.slide, q.page, q.region, q.width, q.format),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('renders a board region and embeds this workspace’s images only', async () => {
    const image = (id: string, src: string) => ({
      id,
      type: 'image',
      frame: { x: 0, y: 0, w: 100, h: 100, rotation: 0 },
      data: { src },
    });
    const root = {
      meta: { title: 'B' },
      elements: [
        image('a', `/api/v1/workspaces/${WS}/images/${IMG}`),
        image('b', `/api/v1/workspaces/other-ws/images/${IMG}`),
        image('c', 'https://example.com/x.png'),
      ],
    };
    const { controller, imageService, withDocument } = harness('board', root);
    const res = await controller.preview(
      WS,
      DOC,
      undefined,
      undefined,
      '0,0,200,100',
      '400',
      'svg',
    );
    expect(withDocument.mock.calls[0][2]).toMatchObject({
      docKeyPrefix: 'board-',
    });
    expect(imageService.getObject).toHaveBeenCalledTimes(1);
    expect(imageService.getObject).toHaveBeenCalledWith(`${WS}/${IMG}`);
    expect(res.svg).toContain('href="data:image/png;base64,iVBORw=="');
    expect(res.target).toMatchObject({
      kind: 'board',
      region: { x: 0, y: 0, width: 200, height: 100 },
    });
    expect(res.height).toBe(200);
  });

  it('degrades an image with a malformed percent-escape to a placeholder', async () => {
    const root = {
      meta: { title: 'B' },
      elements: [
        {
          id: 'a',
          type: 'image',
          frame: { x: 0, y: 0, w: 100, h: 100, rotation: 0 },
          data: { src: `/api/v1/workspaces/%E0%A4%A/images/${IMG}` },
        },
      ],
    };
    const { controller, imageService } = harness('board', root);
    const res = await controller.preview(
      WS,
      DOC,
      undefined,
      undefined,
      '0,0,200,100',
      '400',
      'svg',
    );
    expect(imageService.getObject).not.toHaveBeenCalled();
    expect(res.notes.join(' ')).toMatch(/placeholder/);
  });

  it('embeds an image stored on the configured public API URL', async () => {
    const prev = process.env.PUBLIC_API_URL;
    process.env.PUBLIC_API_URL = 'https://api.example';
    try {
      const root = {
        meta: { title: 'B' },
        elements: [
          {
            id: 'a',
            type: 'image',
            frame: { x: 0, y: 0, w: 100, h: 100, rotation: 0 },
            data: {
              src: `https://api.example/api/v1/workspaces/${WS}/images/${IMG}`,
            },
          },
        ],
      };
      const { controller, imageService } = harness('board', root);
      await controller.preview(WS, DOC, undefined, undefined, '0,0,200,100');
      expect(imageService.getObject).toHaveBeenCalledWith(`${WS}/${IMG}`);
    } finally {
      if (prev === undefined) delete process.env.PUBLIC_API_URL;
      else process.env.PUBLIC_API_URL = prev;
    }
  });

  it('answers 503 when the rasterizer is saturated', async () => {
    const spy = jest.spyOn(rasterizer, 'loadRasterizer').mockReturnValue({
      fonts: [],
      toPng: () =>
        Promise.reject(new rasterizer.RasterizerBusyError('busy, retry')),
    });
    try {
      const { controller } = harness('slides', slidesRoot());
      await expect(controller.preview(WS, DOC)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    } finally {
      spy.mockRestore();
    }
  });

  it('renders a docs page', async () => {
    const { controller, withDocument } = harness('doc', {});
    withDocument.mockImplementationOnce(() =>
      Promise.resolve({
        blocks: [
          {
            id: 'p1',
            type: 'paragraph',
            inlines: [{ text: '안녕하세요', style: {} }],
            style: {},
          },
        ],
      }),
    );
    const res = await controller.preview(
      WS,
      DOC,
      undefined,
      '1',
      undefined,
      undefined,
      'svg',
    );
    expect(res.target).toEqual({ kind: 'page', page: 1, pageCount: 1 });
    expect(res.svg).toContain('안녕하세요');
  });
});
