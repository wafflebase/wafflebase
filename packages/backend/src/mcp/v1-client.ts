/**
 * A small `/api/v1` client the MCP tools call over loopback, authenticated
 * with the caller's own bearer token. Every route it reaches applies the same
 * guards (workspace scope, write scope), validation and webhook attribution
 * as a direct API call — the MCP layer adds no authority of its own.
 */

export type FetchLike = (
  input: string,
  init: {
    method: string;
    headers: Record<string, string>;
    /** JSON text, or a multipart form (`request`'s `form` option). */
    body?: string | FormData;
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

export interface V1ClientOptions {
  baseUrl: string;
  workspaceId: string;
  /** The caller's bearer token (`wfo_…` / `wfb_…`). */
  token: string;
  /**
   * The original client address, forwarded so the per-IP throttle keys on
   * the real caller (honored when `BACKEND_TRUST_PROXY` is set) rather than
   * pooling every MCP user under `127.0.0.1`.
   */
  clientIp?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}

/** A non-2xx answer from `/api/v1`, carrying the server's message. */
export class V1Error extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The body's machine-readable `code`, where a route sends one. */
    readonly code?: string,
  ) {
    super(message);
    this.name = 'V1Error';
  }
}

export type Query = Record<string, string | number | boolean | undefined>;

const DEFAULT_TIMEOUT_MS = 30_000;

export class V1Client {
  private readonly fetchImpl: FetchLike;

  constructor(private readonly options: V1ClientOptions) {
    this.fetchImpl = options.fetch ?? (globalThis.fetch as FetchLike);
  }

  get workspaceId(): string {
    return this.options.workspaceId;
  }

  get<T = unknown>(path: string, query?: Query): Promise<T> {
    return this.request<T>('GET', path, { query });
  }

  post<T = unknown>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('POST', path, { body: body ?? {} });
  }

  patch<T = unknown>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('PATCH', path, { body: body ?? {} });
  }

  delete<T = unknown>(path: string, query?: Query): Promise<T> {
    return this.request<T>('DELETE', path, { query });
  }

  /**
   * `path` is relative to `/api/v1/workspaces/:workspaceId/`; each segment
   * the caller interpolates must already be encoded (see `seg`). `form`
   * sends a multipart body instead of JSON (an upload route such as
   * `POST images`); fetch sets its boundary `Content-Type` itself.
   */
  async request<T>(
    method: string,
    path: string,
    {
      query,
      body,
      form,
    }: { query?: Query; body?: unknown; form?: FormData } = {},
  ): Promise<T> {
    const url = this.url(path, query);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.options.token}`,
      Accept: 'application/json',
      'User-Agent': 'wafflebase-mcp',
    };
    if (this.options.clientIp) {
      headers['X-Forwarded-For'] = this.options.clientIp;
    }
    let payload: string | FormData | undefined;
    if (form !== undefined) {
      payload = form;
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }

    const res = await this.fetchImpl(url, {
      method,
      headers,
      body: payload,
      signal: AbortSignal.timeout(this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
    const text = await res.text();
    const parsed = parseJson(text);
    if (!res.ok) {
      throw new V1Error(
        res.status,
        errorMessage(parsed, text, res.status),
        errorCode(parsed),
      );
    }
    return parsed as T;
  }

  private url(path: string, query?: Query): string {
    const base = this.options.baseUrl.replace(/\/+$/, '');
    const ws = encodeURIComponent(this.options.workspaceId);
    const rel = path.replace(/^\/+/, '');
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) qs.set(key, String(value));
    }
    const suffix = qs.size > 0 ? `?${qs.toString()}` : '';
    return `${base}/api/v1/workspaces/${ws}${rel ? `/${rel}` : ''}${suffix}`;
  }
}

/**
 * Encodes one path segment taken from tool input. It refuses `.` and `..`,
 * which `fetch` resolves: `charts/..` would be the tab itself.
 */
export { seg } from '@wafflebase/core/url';

function parseJson(text: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function errorCode(parsed: unknown): string | undefined {
  const code = (parsed as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' ? code : undefined;
}

/** Nest's error body is `{ statusCode, message, error }`; `message` may be a list. */
function errorMessage(parsed: unknown, raw: string, status: number): string {
  if (parsed && typeof parsed === 'object') {
    const message = (parsed as { message?: unknown }).message;
    if (Array.isArray(message)) return message.map(String).join('; ');
    if (typeof message === 'string' && message) return message;
    const error = (parsed as { error?: unknown }).error;
    if (typeof error === 'string' && error) return error;
  }
  if (typeof parsed === 'string' && parsed) return parsed.slice(0, 500);
  return raw ? raw.slice(0, 500) : `HTTP ${status}`;
}
