import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { DocumentService } from '../../document/document.service';
import { YorkieService } from '../../yorkie/yorkie.service';
import { ImageService } from '../../image/image.service';
import { MAX_IMAGE_UPLOAD_BYTES } from '../../image/image.constants';
import { classifyWorkspaceImageSrc } from '../../image/workspace-image-src';
import { configuredPublicApiUrl } from '../../oauth/oauth-config';
import { UserThrottlerGuard } from '../../notification/user-throttler.guard';
import { YORKIE_DOC_KEY_PREFIXES } from '../../yorkie/yorkie-doc-key';
import { DocsYorkieRoot, readDocsRoot } from '../../yorkie/docs-tree';
import { SlidesYorkieRoot, readSlidesRoot } from '../../yorkie/slides-tree';
import { BoardYorkieRoot, readBoardRoot } from '../../yorkie/board-tree';
import {
  PreviewTargetError,
  imageSources,
  renderPreview,
  type PreviewRequest,
  type PreviewResult,
  type PreviewType,
} from '../../mcp/preview/render-preview';
import {
  RasterizerBusyError,
  loadRasterizer,
} from '../../mcp/preview/rasterizer';

/** Most images embedded in one preview, and their total bytes. */
const MAX_IMAGES = 24;
const MAX_IMAGE_BYTES_TOTAL = 16 * 1024 * 1024;
const IMAGE_MIME = /^image\/(png|jpeg|gif|webp)$/;

/**
 * The per-caller pace of previews. Each one lays out a scene and spends
 * threadpool time rasterizing it, far more than a content read; an agent
 * checks its work a few times a minute. Renders are also gated process-wide
 * (`MAX_CONCURRENT_RENDERS` in preview/rasterizer.ts).
 */
const PREVIEW_THROTTLE = { default: { ttl: 60_000, limit: 30 } };

export type PreviewResponse = PreviewResult & {
  documentId: string;
  documentUpdatedAt?: string;
};

/**
 * `GET .../documents/:documentId/preview` — a picture of a slide, a board
 * viewport or a docs page, rendered on the server (docs/design/mcp-preview.md).
 *
 * The content is read exactly as `GET .../content` reads it (same Yorkie
 * documents, read-only), painted to SVG from the scene/doc model and
 * rasterized to PNG when `@resvg/resvg-js` is installed — else the SVG is
 * returned with a note. The answer is JSON (base64 PNG or SVG text) so the
 * MCP loopback client and the CLI read it like any other v1 route.
 *
 * Query: `slide` (1-based number or id), `page` (1-based, docs),
 * `region` (`x,y,w,h` in board units), `width` (output px, 160–2400),
 * `format` (`png` default, or `svg`). Images stored in this workspace
 * (`classifyWorkspaceImageSrc`) are embedded; other image URLs are never
 * fetched (no outbound requests) and, like a malformed or missing image,
 * render as labelled placeholders. Rasterization runs off the event loop
 * behind a process-wide gate; a saturated gate answers 503.
 */
@Controller('api/v1/workspaces/:workspaceId/documents/:documentId')
@UseGuards(CombinedAuthGuard, WorkspaceScopeGuard, ApiKeyWriteScopeGuard)
export class ApiV1PreviewController {
  constructor(
    private readonly documentService: DocumentService,
    private readonly yorkieService: YorkieService,
    private readonly imageService: ImageService,
  ) {}

  @Get('preview')
  @UseGuards(UserThrottlerGuard)
  @Throttle(PREVIEW_THROTTLE)
  async preview(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Query('slide') slide?: string,
    @Query('page') page?: string,
    @Query('region') region?: string,
    @Query('width') width?: string,
    @Query('format') format?: string,
  ): Promise<PreviewResponse> {
    const req = parseQuery({ slide, page, region, width, format });
    const meta = await this.documentService.getDocumentOrThrow({
      id: documentId,
      workspaceId,
    });
    const type = meta.type;
    if (type !== 'slides' && type !== 'board' && type !== 'doc') {
      throw new BadRequestException(
        `Preview renders slides, board and doc documents; "${documentId}" ` +
          `is a "${type}" document. Use read_document for its content.`,
      );
    }
    const content = await this.readContent(type, documentId);

    let result: PreviewResult;
    try {
      const srcs = imageSources(type, content, req);
      const images = await this.fetchImages(workspaceId, srcs);
      result = await renderPreview(type, content, req, {
        images: { href: (src) => images.get(src) },
        rasterizer: loadRasterizer(),
      });
    } catch (err) {
      if (err instanceof PreviewTargetError) {
        throw new NotFoundException(err.message);
      }
      if (err instanceof RasterizerBusyError) {
        throw new ServiceUnavailableException(err.message);
      }
      throw err;
    }
    return {
      documentId,
      ...(meta.updatedAt
        ? { documentUpdatedAt: new Date(meta.updatedAt).toISOString() }
        : {}),
      ...result,
    };
  }

  private readContent(type: PreviewType, documentId: string): Promise<unknown> {
    if (type === 'doc') {
      return this.yorkieService.withDocument<unknown, DocsYorkieRoot>(
        documentId,
        (doc) => readDocsRoot(doc.getRoot()),
        { docKeyPrefix: YORKIE_DOC_KEY_PREFIXES.doc, syncMode: 'readonly' },
      );
    }
    if (type === 'board') {
      return this.yorkieService.withDocument<unknown, BoardYorkieRoot>(
        documentId,
        (doc) => readBoardRoot(doc.getRoot()),
        { docKeyPrefix: YORKIE_DOC_KEY_PREFIXES.board, syncMode: 'readonly' },
      );
    }
    return this.yorkieService.withDocument<unknown, SlidesYorkieRoot>(
      documentId,
      (doc) => readSlidesRoot(doc.getRoot()),
      { docKeyPrefix: YORKIE_DOC_KEY_PREFIXES.slides, syncMode: 'readonly' },
    );
  }

  /** `data:` URIs for the workspace images among `srcs`; the rest stay placeholders. */
  private async fetchImages(
    workspaceId: string,
    srcs: string[],
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const publicApi = configuredPublicApiUrl();
    let total = 0;
    for (const src of srcs.slice(0, MAX_IMAGES)) {
      const ref = classifyWorkspaceImageSrc(src, workspaceId, publicApi);
      if (ref.kind !== 'stored') continue;
      try {
        const { body, contentType } = await this.imageService.getObject(
          ref.key,
        );
        const mime = (contentType ?? '').split(';')[0].trim().toLowerCase();
        if (!IMAGE_MIME.test(mime)) continue;
        if (body.byteLength > MAX_IMAGE_UPLOAD_BYTES) continue;
        if (total + body.byteLength > MAX_IMAGE_BYTES_TOTAL) break;
        total += body.byteLength;
        out.set(
          src,
          `data:${mime};base64,${Buffer.from(body).toString('base64')}`,
        );
      } catch {
        // Missing or unreadable: the renderer draws a placeholder.
      }
    }
    return out;
  }
}

function parseQuery(q: {
  slide?: string;
  page?: string;
  region?: string;
  width?: string;
  format?: string;
}): PreviewRequest {
  const format = (q.format ?? 'png').toLowerCase();
  if (format !== 'png' && format !== 'svg') {
    throw new BadRequestException("'format' must be png or svg");
  }
  const req: PreviewRequest = { format };
  if (q.slide !== undefined && q.slide.trim() !== '')
    req.slide = q.slide.trim();
  if (q.page !== undefined && q.page !== '') {
    if (!/^\d+$/.test(q.page) || Number(q.page) < 1) {
      throw new BadRequestException("'page' must be a positive integer");
    }
    req.page = Number(q.page);
  }
  if (q.width !== undefined && q.width !== '') {
    const w = Number(q.width);
    if (!Number.isFinite(w) || w <= 0) {
      throw new BadRequestException("'width' must be a positive number");
    }
    req.width = w;
  }
  if (q.region !== undefined && q.region !== '') {
    const parts = q.region.split(',').map((s) => Number(s.trim()));
    if (
      parts.length !== 4 ||
      parts.some((v) => !Number.isFinite(v)) ||
      parts[2] <= 0 ||
      parts[3] <= 0
    ) {
      throw new BadRequestException(
        "'region' must be x,y,width,height with a positive width and height",
      );
    }
    req.region = { x: parts[0], y: parts[1], w: parts[2], h: parts[3] };
  }
  return req;
}
