import {
  Controller,
  Delete,
  Get,
  Inject,
  Logger,
  OnModuleDestroy,
  Optional,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  createMcpHandler,
  type McpHttpHandler,
  type McpRequestContext,
} from '@modelcontextprotocol/server';
import type { Response } from 'express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { McpAuthGuard } from './mcp-auth.guard';
import { toAuthInfo, type McpAuthExtra, type McpRequest } from './mcp-identity';
import { buildMcpServer } from './mcp-server';
import { mcpResourceMetadataUrl, publicApiBaseUrl } from './mcp-url';
import { V1Client, type FetchLike } from './v1-client';

export const MCP_V1_BASE_URL = Symbol('MCP_V1_BASE_URL');
export const MCP_V1_FETCH = Symbol('MCP_V1_FETCH');

/**
 * The remote MCP endpoint (docs/design/remote-mcp.md).
 *
 * Stateless: every POST gets a fresh server instance from the factory, bound
 * to the caller resolved by `McpAuthGuard`. The SDK's `createMcpHandler`
 * serves both protocol eras from that one factory — the 2026-07-28 revision
 * (per-request `_meta` envelope, `server/discover`) and, through its
 * stateless legacy fallback, 2025-11-25 clients that still `initialize`.
 * With no sessions, GET (standalone SSE) and DELETE (session end) are 405.
 */
@Controller('mcp')
export class McpController implements OnModuleDestroy {
  private readonly logger = new Logger(McpController.name);
  private readonly handler: McpHttpHandler;

  constructor(
    @Inject(MCP_V1_BASE_URL) private readonly v1BaseUrl: string,
    @Optional() @Inject(MCP_V1_FETCH) private readonly v1Fetch?: FetchLike,
  ) {
    this.handler = createMcpHandler((ctx) => this.createServer(ctx), {
      onerror: (err) => this.logger.warn(`MCP request failed: ${err.message}`),
      logger: {
        debug: (...args) => this.logger.debug(args.map(String).join(' ')),
        warn: (...args) => this.logger.warn(args.map(String).join(' ')),
      },
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.handler.close();
  }

  @Post()
  @UseGuards(McpAuthGuard)
  async post(@Req() req: McpRequest, @Res() res: Response): Promise<void> {
    const identity = req.mcpIdentity!;
    const base = publicApiBaseUrl(req);
    const authInfo = toAuthInfo(identity, mcpResourceMetadataUrl(base));
    authInfo.extra = { ...authInfo.extra, clientIp: req.ip };

    const abort = new AbortController();
    res.on('close', () => abort.abort());

    const webResponse = await this.handler.fetch(
      toWebRequest(req, abort.signal),
      {
        authInfo,
        parsedBody: req.body,
      },
    );
    await sendWebResponse(webResponse, res);
  }

  @Get()
  get(@Res() res: Response): void {
    methodNotAllowed(res);
  }

  @Delete()
  remove(@Res() res: Response): void {
    methodNotAllowed(res);
  }

  private createServer(ctx: McpRequestContext) {
    const extra = (ctx.authInfo?.extra ?? {}) as Partial<McpAuthExtra> & {
      clientIp?: string;
    };
    if (!ctx.authInfo || !extra.workspaceId) {
      // Unreachable behind McpAuthGuard; refuse rather than serve unbound.
      throw new Error('MCP request reached the server without an identity');
    }
    const v1 = new V1Client({
      baseUrl: this.v1BaseUrl,
      workspaceId: extra.workspaceId,
      token: ctx.authInfo.token,
      clientIp: extra.clientIp,
      fetch: this.v1Fetch,
    });
    return buildMcpServer({ v1 });
  }
}

function methodNotAllowed(res: Response): void {
  res
    .status(405)
    .setHeader('Allow', 'POST')
    .json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed.' },
      id: null,
    });
}

/**
 * The Express request as a web `Request` for the SDK. Nest's JSON parser has
 * already drained the body, so the parsed value is re-serialized here and
 * also handed over as `parsedBody` (which the SDK prefers).
 */
function toWebRequest(req: McpRequest, signal: AbortSignal): Request {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined || key === 'content-length') continue;
    for (const v of Array.isArray(value) ? value : [value])
      headers.append(key, v);
  }
  const url = `${req.protocol}://${req.get('host') ?? 'localhost'}${req.originalUrl}`;
  const hasBody = req.body !== undefined && req.method !== 'GET';
  return new Request(url, {
    method: req.method,
    headers,
    body: hasBody
      ? typeof req.body === 'string'
        ? req.body
        : JSON.stringify(req.body)
      : undefined,
    signal,
  });
}

/**
 * Write a web `Response` (JSON or an SSE stream) to the Express response.
 * Once headers are out, a stream failure (usually the client disconnecting)
 * can only end the response, never become an error answer.
 */
async function sendWebResponse(
  web: globalThis.Response,
  res: Response,
): Promise<void> {
  res.status(web.status);
  web.headers.forEach((value, key) => res.setHeader(key, value));
  if (!web.body) {
    res.end();
    return;
  }
  res.flushHeaders();
  try {
    await pipeline(
      Readable.fromWeb(web.body as unknown as NodeReadableStream),
      res,
    );
  } catch {
    if (!res.writableEnded) res.end();
  }
}
