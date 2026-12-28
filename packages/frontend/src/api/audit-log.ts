import { workspacesApiMessages } from "./workspaces.messages";
import { fetchWithAuth } from "./auth";
import { assertOk } from "./http-error";
import { seg } from "./url";

/**
 * Client for `workspaces/:workspaceId/audit-log` (owners only, JWT only).
 * Types mirror `packages/backend/src/audit/audit-log.dto.ts`; see
 * `docs/design/audit-log.md`.
 */

const BASE = `${import.meta.env.VITE_BACKEND_API_URL}/workspaces`;

export interface AuditEvent {
  id: string;
  createdAt: string;
  /** `<group>.<verb>`; a newer server may send one this build doesn't know. */
  action: string;
  /** Null when no person acted. `name` is null once the account is deleted. */
  actor: { id: number; name: string | null; email: string | null } | null;
  /** How they were signed in; `name` is the API key's or the app's. */
  via: { type: string; name: string | null } | null;
  target: { type: string; id: string | null; name: string | null };
  /** Whose API key it is; null when unknown or not a key. */
  ownerName: string | null;
  metadata: Record<string, unknown> | null;
}

export interface AuditLogPage {
  events: AuditEvent[];
  nextCursor: string | null;
}

/** Somebody the log names; `name` and `email` null once their account is deleted. */
export interface AuditActor {
  id: number;
  name: string | null;
  email: string | null;
}

export interface AuditFilter {
  /** An action (`share_link.created`) or a group (`share_link`). */
  action?: string;
  actorId?: number;
  /** ISO instants: `from` inclusive, `to` exclusive. */
  from?: string;
  to?: string;
}

function query(filter: AuditFilter, more: Record<string, string> = {}) {
  const params = new URLSearchParams(more);
  for (const [key, value] of Object.entries(filter)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

export async function fetchAuditLog(
  workspaceId: string,
  filter: AuditFilter,
  cursor: string | null,
): Promise<AuditLogPage> {
  const res = await fetchWithAuth(
    `${BASE}/${seg(workspaceId)}/audit-log${query(
      filter,
      cursor ? { cursor } : {},
    )}`,
  );
  await assertOk(res, workspacesApiMessages().loadAuditLogFailed);
  return res.json();
}

export async function fetchAuditActors(
  workspaceId: string,
): Promise<AuditActor[]> {
  const res = await fetchWithAuth(
    `${BASE}/${seg(workspaceId)}/audit-log/actors`,
  );
  await assertOk(res, workspacesApiMessages().loadAuditLogFailed);
  return res.json();
}

/** The matching events as CSV, and whether the server had to cut it short. */
export async function exportAuditLog(
  workspaceId: string,
  filter: AuditFilter,
): Promise<{ blob: Blob; truncated: boolean }> {
  const res = await fetchWithAuth(
    `${BASE}/${seg(workspaceId)}/audit-log/export${query(filter)}`,
  );
  await assertOk(res, workspacesApiMessages().exportAuditLogFailed, {
    statusMessages: { 429: workspacesApiMessages().exportAuditLogBusy },
  });
  return {
    blob: await res.blob(),
    truncated: res.headers.get("X-Audit-Log-Truncated") === "true",
  };
}
