import type {
  FormAnswers,
  FormDefinition,
  FormResponsesPage,
  FormStatus,
  FormSubmitRequest,
  FormSubmitResponse,
} from '@wafflebase/core/forms';
import type { CliConfig } from '../config/config.js';
import { fetchOrThrow } from '../errors.js';
import {
  authorizationHeader,
  type ApiResponse,
  type HttpClient,
} from './http-client.js';
import { seg } from './url.js';

/**
 * The form routes (docs/tasks/active/20261218-forms-mvp-todo.md § REST
 * contract). Kept beside `HttpClient` rather than inside it: the workspace
 * routes go through its public `request()`, and the one public route needs a
 * URL outside the workspace base.
 *
 * Every path builder here is shared by the request and the `--dry-run`
 * preview, so the preview is the request.
 */

/** `/forms/:documentId[rest]`, relative to the workspace v1 base. */
export function formPath(documentId: string, rest = ''): string {
  return `/forms/${seg(documentId)}${rest}`;
}

/** `GET /forms/:id/responses` with the paging the caller named. */
export function formResponsesPath(
  documentId: string,
  page: { offset?: number; limit?: number } = {},
): string {
  const params = new URLSearchParams();
  if (page.offset !== undefined) params.set('offset', String(page.offset));
  if (page.limit !== undefined) params.set('limit', String(page.limit));
  const qs = params.toString();
  return formPath(documentId, `/responses${qs ? `?${qs}` : ''}`);
}

function origin(config: CliConfig): string {
  return config.server.replace(/\/$/, '');
}

/**
 * The public, workspace-less form routes (`/api/v1/public/forms/:publicId`).
 * Respondents reach these without a workspace, so they cannot hang off
 * `apiV1Base`.
 */
export function publicFormUrl(
  config: CliConfig,
  publicId: string,
  rest = '',
): string {
  return `${origin(config)}/api/v1/public/forms/${seg(publicId)}${rest}`;
}

export function createForm(client: HttpClient, title: string) {
  return client.request<{ id: string; title: string; type: string }>(
    'POST',
    '/documents',
    { title, type: 'form' },
  );
}

export function getFormStatus(client: HttpClient, documentId: string) {
  return client.request<FormStatus>('GET', formPath(documentId));
}

/** The draft definition, as the builder holds it now. */
export function getFormDefinition(client: HttpClient, documentId: string) {
  return client.request<FormDefinition>(
    'GET',
    formPath(documentId, '/definition'),
  );
}

/** Replace the draft definition; the server sanitizes and echoes it. */
export function putFormDefinition(
  client: HttpClient,
  documentId: string,
  definition: unknown,
) {
  return client.request<FormDefinition>(
    'PUT',
    formPath(documentId, '/definition'),
    definition,
  );
}

export function publishForm(client: HttpClient, documentId: string) {
  return client.request<FormStatus>('POST', formPath(documentId, '/publish'));
}

export function linkForm(
  client: HttpClient,
  documentId: string,
  sheetId?: string,
) {
  return client.request<FormStatus>(
    'POST',
    formPath(documentId, '/link'),
    linkBody(sheetId),
  );
}

/** `{}` links a new sheet; `{ sheetId }` an existing one. */
export function linkBody(sheetId?: string): { sheetId?: string } {
  return sheetId ? { sheetId } : {};
}

export function listFormResponses(
  client: HttpClient,
  documentId: string,
  page: { offset?: number; limit?: number } = {},
) {
  return client.request<FormResponsesPage>(
    'GET',
    formResponsesPath(documentId, page),
  );
}

/**
 * Submit one response. The route is public with optional auth: the caller's
 * credential is sent when there is one, so a `members` form sees who is
 * responding, and a `link` form accepts it either way.
 */
export async function submitFormResponse(
  config: CliConfig,
  publicId: string,
  answers: FormAnswers,
): Promise<ApiResponse<FormSubmitResponse | unknown>> {
  const auth = authorizationHeader(config);
  const body: FormSubmitRequest = { answers };
  const res = await fetchOrThrow(publicFormUrl(config, publicId, '/responses'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(auth ? { Authorization: auth } : {}),
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as unknown;
  return { ok: res.ok, status: res.status, data };
}
