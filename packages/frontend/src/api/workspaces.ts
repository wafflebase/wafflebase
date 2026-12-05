import type { Document, DocumentType } from "@/types/documents";
import type { TestConnectionResult } from "@/types/datasource";
import type { MetricSeriesPoint } from "./analytics";
import { fetchWithAuth } from "./auth";
import { assertOk } from "./http-error";
import { seg } from "./url";

const BASE = `${import.meta.env.VITE_BACKEND_API_URL}/workspaces`;

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
}

export interface WorkspaceMember {
  id: string;
  role: string;
  joinedAt: string;
  user: {
    id: number;
    username: string;
    email: string;
    photo?: string;
    /** "bot" for a bot member (docs/design/chat.md § Bot Members). */
    kind?: "person" | "bot";
  };
}

export interface WorkspaceDetail extends Workspace {
  members: WorkspaceMember[];
}

export interface WorkspaceInvite {
  id: string;
  token: string;
  role: string;
  createdAt: string;
  expiresAt: string | null;
}

/**
 * Fetches workspaces.
 */
export async function fetchWorkspaces(): Promise<Workspace[]> {
  const res = await fetchWithAuth(BASE);
  await assertOk(res, "Couldn't load workspaces");
  return res.json();
}

/**
 * Fetches workspace.
 */
export async function fetchWorkspace(id: string): Promise<WorkspaceDetail> {
  const res = await fetchWithAuth(`${BASE}/${seg(id)}`);
  await assertOk(res, "Couldn't load the workspace");
  return res.json();
}

/**
 * Creates workspace.
 */
export async function createWorkspace(data: {
  name: string;
}): Promise<Workspace> {
  const res = await fetchWithAuth(BASE, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  await assertOk(res, "Couldn't create the workspace");
  return res.json();
}

/**
 * Updates workspace.
 */
export async function updateWorkspace(
  id: string,
  data: { name?: string; slug?: string },
): Promise<Workspace> {
  const res = await fetchWithAuth(`${BASE}/${seg(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  await assertOk(res, "Couldn't update the workspace");
  return res.json();
}

/**
 * Deletes workspace.
 */
export async function deleteWorkspace(id: string): Promise<void> {
  const res = await fetchWithAuth(`${BASE}/${seg(id)}`, {
    method: "DELETE",
  });
  await assertOk(res, "Couldn't delete the workspace");
}

/**
 * Removes member from workspace.
 */
export async function removeMember(
  workspaceId: string,
  userId: number,
): Promise<void> {
  const res = await fetchWithAuth(
    `${BASE}/${seg(workspaceId)}/members/${seg(String(userId))}`,
    { method: "DELETE" },
  );
  await assertOk(res, "Couldn't remove the member");
}

/**
 * Creates workspace invite.
 */
export async function createInvite(
  workspaceId: string,
  data?: { role?: string; expiration?: string },
): Promise<WorkspaceInvite> {
  const res = await fetchWithAuth(`${BASE}/${seg(workspaceId)}/invites`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data || {}),
  });
  await assertOk(res, "Couldn't create the invite link");
  return res.json();
}

/**
 * Fetches workspace invites.
 */
export async function fetchInvites(
  workspaceId: string,
): Promise<WorkspaceInvite[]> {
  const res = await fetchWithAuth(`${BASE}/${seg(workspaceId)}/invites`);
  await assertOk(res, "Couldn't load invite links");
  return res.json();
}

/**
 * Revokes workspace invite.
 */
export async function revokeInvite(
  workspaceId: string,
  inviteId: string,
): Promise<void> {
  const res = await fetchWithAuth(
    `${BASE}/${seg(workspaceId)}/invites/${seg(inviteId)}`,
    { method: "DELETE" },
  );
  await assertOk(res, "Couldn't revoke the invite link");
}

/**
 * Accepts workspace invite.
 */
export async function acceptInvite(
  token: string,
): Promise<{ workspaceId: string }> {
  const res = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/invites/${seg(token)}/accept`,
    { method: "POST" },
  );
  await assertOk(res, "Couldn't accept the invite");
  return res.json();
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  /**
   * The member who minted the key, and whose authority it carries. A member
   * only ever sees their own; an owner sees the whole workspace's, which is
   * the case this field is here to label.
   */
  createdBy: number;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
}

export interface ApiKeyCreateResponse {
  id: string;
  name: string;
  prefix: string;
  key: string;
}

/**
 * Fetches API keys for a workspace.
 */
export async function fetchApiKeys(workspaceId: string): Promise<ApiKey[]> {
  const res = await fetchWithAuth(`${BASE}/${seg(workspaceId)}/api-keys`);
  await assertOk(res, "Couldn't load API keys");
  return res.json();
}

/**
 * Creates an API key for a workspace.
 */
export async function createApiKey(
  workspaceId: string,
  data: { name: string },
): Promise<ApiKeyCreateResponse> {
  const res = await fetchWithAuth(`${BASE}/${seg(workspaceId)}/api-keys`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  await assertOk(res, "Couldn't create the API key");
  return res.json();
}

/**
 * Revokes an API key.
 */
export async function revokeApiKey(
  workspaceId: string,
  keyId: string,
): Promise<void> {
  const res = await fetchWithAuth(`${BASE}/${seg(workspaceId)}/api-keys/${seg(keyId)}`, {
    method: "DELETE",
  });
  await assertOk(res, "Couldn't revoke the API key");
}

/**
 * Fetches workspace documents. Pass `folderId` to list a folder's contents;
 * omit it to list the workspace root.
 */
export async function fetchWorkspaceDocuments(
  workspaceId: string,
  folderId?: string | null,
): Promise<Document[]> {
  const qs = folderId ? `?folderId=${encodeURIComponent(folderId)}` : "";
  const res = await fetchWithAuth(`${BASE}/${seg(workspaceId)}/documents${qs}`);
  await assertOk(res, "Couldn't load documents");
  return res.json();
}

/**
 * Fetches the workspace's "Active now" documents: every live document
 * someone *other than* the signed-in user currently has open, with the
 * `editors` presence the documents list renders. Empty when nobody else is
 * in a document — and also when the server cannot reach Yorkie, since
 * presence is best-effort there.
 */
export async function fetchActiveDocuments(
  workspaceId: string,
): Promise<Document[]> {
  const res = await fetchWithAuth(`${BASE}/${seg(workspaceId)}/active`);
  await assertOk(res, "Couldn't load who's active");
  return res.json();
}

/** How often "Active now" is re-read — the documents list's own cadence. */
export const ACTIVE_REFRESH_MS = 5000;

/**
 * The react-query key the Active now page and the sidebar badge share, so
 * the two read one poll. It lives beside its fetcher rather than in a module
 * of its own: the sidebar is in the always-loaded shell and the page is a
 * lazy route, so a separate module would split out as its own chunk.
 */
export function activeDocumentsKey(workspaceId: string) {
  return ["workspaces", workspaceId, "active"] as const;
}

export interface WorkspaceAnalytics {
  enabled: boolean;
  totalViews: number;
  uniqueVisitors: number;
  viewsByDay: MetricSeriesPoint[];
  byDocument: {
    documentId: string;
    title: string;
    views: number;
    uniqueVisitors: number;
    /** Whether the caller may open this document's (manager-gated) detail
     * dashboard. False rows must not be linked — they would 403. */
    canManage: boolean;
  }[];
}

/**
 * Whether the deployment has analytics configured (a StarRocks warehouse to
 * read from). Used to hide the Analytics nav entry when it is not.
 */
export async function fetchAnalyticsEnabled(): Promise<boolean> {
  const res = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/analytics/enabled`,
  );
  if (!res.ok) return false;
  const data = (await res.json()) as { enabled?: boolean };
  return Boolean(data.enabled);
}

/**
 * Fetches aggregated view analytics for a workspace (member-gated).
 */
export async function getWorkspaceAnalytics(
  workspaceId: string,
  range?: { from?: string; to?: string },
): Promise<WorkspaceAnalytics> {
  const qs = new URLSearchParams();
  if (range?.from) qs.set("from", range.from);
  if (range?.to) qs.set("to", range.to);
  const suffix = qs.toString() ? `?${qs}` : "";
  const res = await fetchWithAuth(`${BASE}/${seg(workspaceId)}/analytics${suffix}`);
  await assertOk(res, "Couldn't load analytics");
  return res.json();
}

/**
 * Creates workspace document.
 */
export async function createWorkspaceDocument(
  workspaceId: string,
  data: {
    title: string;
    type?: DocumentType;
    fileId?: string;
    fileSize?: number;
    mimeType?: string;
    folderId?: string | null;
  },
) {
  const res = await fetchWithAuth(`${BASE}/${seg(workspaceId)}/documents`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  await assertOk(res, "Couldn't create the document");
  return res.json();
}

/**
 * Fetches workspace data sources.
 */
export async function fetchWorkspaceDataSources(workspaceId: string) {
  const res = await fetchWithAuth(`${BASE}/${seg(workspaceId)}/datasources`);
  await assertOk(res, "Couldn't load data sources");
  return res.json();
}

/**
 * Creates workspace data source.
 */
export async function createWorkspaceDataSource(
  workspaceId: string,
  data: Record<string, unknown>,
) {
  const res = await fetchWithAuth(`${BASE}/${seg(workspaceId)}/datasources`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  await assertOk(res, "Couldn't create the data source");
  return res.json();
}

/**
 * Tests workspace data source settings without saving them.
 */
export async function testWorkspaceDataSourceConfig(
  workspaceId: string,
  data: {
    host: string;
    port: number;
    database: string;
    username: string;
    password: string;
    sslEnabled: boolean;
  },
): Promise<TestConnectionResult> {
  const res = await fetchWithAuth(`${BASE}/${seg(workspaceId)}/datasources/test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  await assertOk(res, "Couldn't test the connection");
  return res.json();
}
