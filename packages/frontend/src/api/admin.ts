import { accountApiMessages } from "./account.messages";
import { fetchWithAuth } from "./auth";
import { assertOk } from "./http-error";

const API = import.meta.env.VITE_BACKEND_API_URL;

/** What waits for an admin, by queue. Mirrors the backend's `AdminSummary`. */
export interface AdminSummary {
  /** Template submissions awaiting a decision (`/admin/templates`). */
  templateReviews: number;
  /** Open reports against gallery listings (`/admin/templates`). */
  templateReports: number;
  /** Open reports against chat messages and comments (`/admin/reports`). */
  contentReports: number;
}

/**
 * Query key for the summary. The admin pages invalidate it after a decision,
 * so the account menu's counts follow the queues.
 */
export const ADMIN_SUMMARY_KEY = ["admin-summary"] as const;

/** `GET /admin/summary`. Admin only: anyone else gets a 403. */
export async function fetchAdminSummary(): Promise<AdminSummary> {
  const res = await fetchWithAuth(`${API}/admin/summary`);
  await assertOk(res, accountApiMessages().loadAdminSummaryFailed);
  return res.json();
}

/** An account as `/admin/accounts` lists it. */
export interface AdminAccount {
  id: number;
  username: string;
  email: string;
  authProvider: string;
  /** When it was suspended, or null while active. */
  disabledAt: string | null;
}

/** Accounts matching `query`; the suspended ones when it is empty. */
export async function fetchAdminAccounts(
  query: string,
): Promise<AdminAccount[]> {
  const res = await fetchWithAuth(
    `${API}/admin/accounts?q=${encodeURIComponent(query)}`,
  );
  await assertOk(res, accountApiMessages().loadAdminAccountsFailed);
  return res.json();
}

/** Accounts made, refused, suspended and restored, and deleted workspaces. */
export async function exportServerAuditLog(): Promise<{
  blob: Blob;
  truncated: boolean;
}> {
  const res = await fetchWithAuth(`${API}/admin/audit-log/export`);
  await assertOk(res, accountApiMessages().exportServerLogFailed, {
    statusMessages: { 429: accountApiMessages().exportServerLogBusy },
  });
  return {
    blob: await res.blob(),
    truncated: res.headers.get("X-Audit-Log-Truncated") === "true",
  };
}

/** Suspend an account, which signs it out everywhere, or restore it. */
export async function setAccountSuspended(
  id: number,
  suspended: boolean,
): Promise<AdminAccount> {
  const res = await fetchWithAuth(
    `${API}/admin/accounts/${id}/${suspended ? "suspend" : "restore"}`,
    { method: "POST" },
  );
  await assertOk(res, accountApiMessages().changeAdminAccountFailed);
  return res.json();
}
