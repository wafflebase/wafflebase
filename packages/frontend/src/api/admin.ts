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
