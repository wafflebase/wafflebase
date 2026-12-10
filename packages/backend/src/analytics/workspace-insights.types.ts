/**
 * The Postgres-backed Analytics tabs (Realtime, Content, Sharing) of
 * `docs/design/workspace-analytics-tabs.md` § API. Mirrored in the frontend
 * `src/api/`.
 */

/** A document as the tabs list it. */
export interface InsightDocument {
  id: string;
  type: string;
  title: string;
  folderId: string | null;
}

export interface WorkspaceRealtime {
  /** ISO 8601. */
  generatedAt: string;
  /** Other members who are not offline (away counts as online). */
  othersOnline: number;
  /** Documents with at least one other member, most people first. */
  documents: (InsightDocument & { userIds: number[] })[];
  /** Online, but not placed on a live document of this workspace. */
  othersElsewhere: number;
  /** `updatedAt` within the last 30 minutes, newest first, at most 20. */
  recentlyEdited: (InsightDocument & { updatedAt: string })[];
  /** Distinct live share sessions; null when the warehouse is off. */
  shareViewersNow: number | null;
}

export interface WorkspaceContent {
  totalDocuments: number;
  /** SUM(fileSize) over live documents. */
  storageBytes: number;
  byType: { type: string; count: number }[];
  /** `createdAt` in the window, per UTC day ('YYYY-MM-DD'), days with none omitted. */
  createdByDay: { date: string; value: number }[];
  createdInRange: number;
  /** `updatedAt` in the window. */
  editedInRange: number;
  /** Not edited for 90 days or more, oldest first, at most 20. */
  stale: (InsightDocument & { updatedAt: string })[];
  /** Links posted in public channels within the window, at most 10. */
  mostDiscussed: {
    id: string;
    type: string;
    title: string;
    mentions: number;
  }[];
}

export interface WorkspaceSharing {
  totalLinks: number;
  byRole: { role: string; count: number }[];
  neverExpiring: number;
  /** `expiresAt` within the next 7 days. */
  expiringSoon: number;
  /** Newest first, at most 100. */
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
 * Counts distinct share-link sessions live in a workspace right now, or null
 * when no warehouse is configured. Wired by the module once the warehouse
 * offers it; until then Realtime answers null.
 */
export type ShareViewersNowProvider = (
  workspaceId: string,
) => Promise<number | null>;
