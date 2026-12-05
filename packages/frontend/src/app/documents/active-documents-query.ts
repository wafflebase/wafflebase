/**
 * The shared shape of the "Active now" read. Its own module so the sidebar
 * badge can poll it without importing the page — which would pull the page's
 * table and its lazy chunk into the always-loaded shell.
 */

/** How often presence is re-read — the documents list's own cadence. */
export const ACTIVE_REFRESH_MS = 5000;

/** The react-query key the Active now page and the sidebar badge share. */
export function activeDocumentsKey(workspaceId: string) {
  return ["workspaces", workspaceId, "active"] as const;
}
