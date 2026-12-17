import { workspacesApiMessages } from "./workspaces.messages";
import type { MetricSeriesPoint } from "./analytics";
import { fetchWithAuth } from "./auth";
import { assertOk } from "./http-error";
import { seg } from "./url";

/*
 * The Realtime, Content and Sharing tabs of workspace Analytics
 * (docs/design/workspace-analytics-tabs.md § API). Unlike Overview they read
 * Postgres, so they answer on deployments without a warehouse too.
 */

const base = (workspaceId: string) =>
  `${import.meta.env.VITE_BACKEND_API_URL}/workspaces/${seg(workspaceId)}/analytics`;

/*
 * How many rows the server returns at most. They mirror the backend's caps
 * (`RECENTLY_EDITED_LIMIT` and `STALE_LIMIT` in
 * packages/backend/src/analytics/workspace-insights.service.ts) so a full
 * list can say it is cut off; change them together.
 */
export const RECENTLY_EDITED_LIMIT = 20;
export const STALE_LIMIT = 20;

/** A document as these endpoints list it. */
export interface InsightDocument {
  id: string;
  type: string;
  title: string;
  folderId: string | null;
}

export interface WorkspaceRealtime {
  generatedAt: string;
  /** Other members not offline. */
  othersOnline: number;
  /** Documents with at least one other member in them, most people first.
   * `userIds` never holds the viewer. */
  documents: (InsightDocument & { userIds: number[] })[];
  /** Online, but not placed on a document of this workspace. */
  othersElsewhere: number;
  /** Edited in the last 30 minutes, newest first. */
  recentlyEdited: (InsightDocument & { updatedAt: string })[];
  /** Live share-link sessions; null when the warehouse is off. */
  shareViewersNow: number | null;
}

export interface WorkspaceContent {
  totalDocuments: number;
  storageBytes: number;
  byType: { type: string; count: number }[];
  createdByDay: MetricSeriesPoint[];
  createdInRange: number;
  editedInRange: number;
  /** Not edited for 90 days or more, oldest first. */
  stale: (InsightDocument & { updatedAt: string })[];
  /** Mentioned in public chat channels in the range. */
  mostDiscussed: { id: string; type: string; title: string; mentions: number }[];
}

export interface WorkspaceSharing {
  totalLinks: number;
  byRole: { role: string; count: number }[];
  neverExpiring: number;
  /** `expiresAt` within the next 7 days. */
  expiringSoon: number;
  links: {
    id: string;
    role: string;
    createdAt: string;
    expiresAt: string | null;
    creator: string | null;
    document: { id: string; type: string; title: string };
  }[];
}

/**
 * The Realtime query key. Built from the *resolved* workspace id, never the
 * URL slug, so the chat stream's presence/location frames can invalidate it
 * whichever form the URL carries.
 */
export function workspaceRealtimeKey(workspaceId: string) {
  return ["workspaces", workspaceId, "analytics", "realtime"] as const;
}

/** Who is in which document right now (member-gated). */
export async function getWorkspaceRealtime(
  workspaceId: string,
): Promise<WorkspaceRealtime> {
  const res = await fetchWithAuth(`${base(workspaceId)}/realtime`);
  await assertOk(res, workspacesApiMessages().loadRealtimeActivityFailed);
  return res.json();
}

/** Documents created, edited, gone stale and discussed (member-gated). */
export async function getWorkspaceContent(
  workspaceId: string,
  range?: { from?: string; to?: string },
): Promise<WorkspaceContent> {
  const qs = new URLSearchParams();
  if (range?.from) qs.set("from", range.from);
  if (range?.to) qs.set("to", range.to);
  const suffix = qs.toString() ? `?${qs}` : "";
  const res = await fetchWithAuth(`${base(workspaceId)}/content${suffix}`);
  await assertOk(res, workspacesApiMessages().loadContentAnalyticsFailed);
  return res.json();
}

/** The workspace's live share links (owner-only). */
export async function getWorkspaceSharing(
  workspaceId: string,
): Promise<WorkspaceSharing> {
  const res = await fetchWithAuth(`${base(workspaceId)}/sharing`);
  await assertOk(res, workspacesApiMessages().loadShareLinksFailed);
  return res.json();
}
