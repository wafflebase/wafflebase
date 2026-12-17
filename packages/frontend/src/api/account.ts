import { accountApiMessages } from "./account.messages";
import { fetchWithAuth } from "./auth";
import { assertOk } from "./http-error";

const BASE = `${import.meta.env.VITE_BACKEND_API_URL}/users/me`;

export type AccountWorkspaceRef = { id: string; name: string; slug: string };

/**
 * What deleting the account would do right now (`GET /users/me/deletion`):
 * the workspaces deleted with it (nobody else is in them), the ones it
 * leaves, and the ones that block it (the user is their only owner and other
 * people are members).
 */
export type AccountDeletionPreview = {
  deleteWorkspaces: AccountWorkspaceRef[];
  leaveWorkspaces: AccountWorkspaceRef[];
  blockingWorkspaces: AccountWorkspaceRef[];
};

export async function fetchAccountDeletionPreview(): Promise<AccountDeletionPreview> {
  const res = await fetchWithAuth(`${BASE}/deletion`);
  await assertOk(res, accountApiMessages().checkDeletionFailed);
  return res.json();
}

/**
 * Deletes the signed-in account. `confirmation` is the account's email
 * address as the user typed it. The server expires the session cookies on
 * success, so the caller only has to leave the app.
 */
export async function deleteAccount(confirmation: string): Promise<void> {
  const res = await fetchWithAuth(BASE, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ confirmation }),
  });
  await assertOk(res, accountApiMessages().deleteAccountFailed);
}

/** Mirrors the server's check: case and surrounding spaces don't matter. */
export function confirmationMatches(typed: string, email: string): boolean {
  return typed.trim().toLowerCase() === email.trim().toLowerCase();
}
