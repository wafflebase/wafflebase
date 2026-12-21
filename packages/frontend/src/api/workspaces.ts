import { workspacesApiMessages } from "./workspaces.messages";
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
  /** Workspace chat is on for every member (owner setting, off by default). */
  chatEnabled: boolean;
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
  await assertOk(res, workspacesApiMessages().loadWorkspacesFailed);
  return res.json();
}

/**
 * Fetches workspace.
 */
export async function fetchWorkspace(id: string): Promise<WorkspaceDetail> {
  const res = await fetchWithAuth(`${BASE}/${seg(id)}`);
  await assertOk(res, workspacesApiMessages().loadWorkspaceFailed);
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
  await assertOk(res, workspacesApiMessages().createWorkspaceFailed);
  return res.json();
}

/**
 * Updates workspace.
 */
export async function updateWorkspace(
  id: string,
  data: { name?: string; slug?: string; chatEnabled?: boolean },
): Promise<Workspace> {
  const res = await fetchWithAuth(`${BASE}/${seg(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  await assertOk(res, workspacesApiMessages().updateWorkspaceFailed);
  return res.json();
}

/**
 * Saves the caller's own order of their workspaces (the switcher's order,
 * and the one `fetchWorkspaces` returns). `workspaceIds` must list every
 * workspace the caller belongs to, each once; the server answers 400
 * otherwise. Resolves to the workspaces in the new order.
 */
export async function reorderWorkspaces(
  workspaceIds: string[],
): Promise<Workspace[]> {
  const res = await fetchWithAuth(`${BASE}/order`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspaceIds }),
  });
  await assertOk(res, workspacesApiMessages().reorderWorkspacesFailed);
  return res.json();
}

/**
 * Deletes workspace.
 */
export async function deleteWorkspace(id: string): Promise<void> {
  const res = await fetchWithAuth(`${BASE}/${seg(id)}`, {
    method: "DELETE",
  });
  await assertOk(res, workspacesApiMessages().deleteWorkspaceFailed);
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
  await assertOk(res, workspacesApiMessages().removeMemberFailed);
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
  await assertOk(res, workspacesApiMessages().createInviteLinkFailed);
  return res.json();
}

/**
 * Fetches workspace invites.
 */
export async function fetchInvites(
  workspaceId: string,
): Promise<WorkspaceInvite[]> {
  const res = await fetchWithAuth(`${BASE}/${seg(workspaceId)}/invites`);
  await assertOk(res, workspacesApiMessages().loadInviteLinksFailed);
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
  await assertOk(res, workspacesApiMessages().revokeInviteLinkFailed);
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
  await assertOk(res, workspacesApiMessages().acceptInviteFailed);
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
  await assertOk(res, workspacesApiMessages().loadApiKeysFailed);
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
  await assertOk(res, workspacesApiMessages().createApiKeyFailed);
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
  await assertOk(res, workspacesApiMessages().revokeApiKeyFailed);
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
  await assertOk(res, workspacesApiMessages().loadDocumentsFailed);
  return res.json();
}

/**
 * The workspace's most recently modified documents across every folder, in
 * the list's row shape — the Recents row's source.
 */
export async function fetchRecentWorkspaceDocuments(
  workspaceId: string,
  limit = 6,
): Promise<Document[]> {
  const res = await fetchWithAuth(
    `${BASE}/${seg(workspaceId)}/documents/recent?limit=${limit}`,
  );
  await assertOk(res, workspacesApiMessages().loadRecentDocumentsFailed);
  return res.json();
}

/** One page of a workspace title search (docs/design/document-search.md). */
export interface DocumentSearchResult {
  /** Best match first: exact title, prefix, then substring; newest within. */
  documents: Document[];
  /** More documents matched than were returned. */
  hasMore: boolean;
}

/**
 * Searches every live document in the workspace by title. `folderId`
 * narrows to that folder and every folder under it; `types` to those
 * document types.
 */
export async function searchWorkspaceDocuments(
  workspaceId: string,
  params: { q: string; folderId?: string | null; types?: readonly string[] },
  signal?: AbortSignal,
): Promise<DocumentSearchResult> {
  const qs = new URLSearchParams({ q: params.q });
  if (params.folderId) qs.set("folderId", params.folderId);
  if (params.types && params.types.length > 0) {
    qs.set("types", [...params.types].sort().join(","));
  }
  const res = await fetchWithAuth(
    `${BASE}/${seg(workspaceId)}/documents/search?${qs}`,
    { signal },
  );
  await assertOk(res, workspacesApiMessages().searchDocumentsFailed);
  return res.json();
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
  /** The totals above, split by who viewed: members in the editor, or
   * visitors through a share link. */
  bySource: {
    members: { views: number; uniqueVisitors: number };
    shareLinks: { views: number; uniqueVisitors: number };
  };
  viewsByDayBySource: { date: string; members: number; shareLinks: number }[];
  /** Share-link opens only. */
  audience: {
    signedIn: number;
    anonymous: number;
    byBrowser: { key: string; views: number }[];
  };
  /** Views by document type, both sources. */
  byDocType: { key: string; views: number }[];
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
  await assertOk(res, workspacesApiMessages().loadAnalyticsFailed);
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
  await assertOk(res, workspacesApiMessages().createDocumentFailed);
  return res.json();
}

/**
 * Fetches workspace data sources.
 */
export async function fetchWorkspaceDataSources(workspaceId: string) {
  const res = await fetchWithAuth(`${BASE}/${seg(workspaceId)}/datasources`);
  await assertOk(res, workspacesApiMessages().loadDataSourcesFailed);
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
  await assertOk(res, workspacesApiMessages().createDataSourceFailed);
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
  await assertOk(res, workspacesApiMessages().testConnectionFailed);
  return res.json();
}
