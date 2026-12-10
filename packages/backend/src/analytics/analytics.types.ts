export const VIEW_EVENT_TYPES = [
  'open',
  'heartbeat',
  'tabchange',
  'close',
] as const;
export type ViewEventType = (typeof VIEW_EVENT_TYPES)[number];

/** Raw event as sent by the browser beacon (client-supplied fields only). */
export interface ViewEventInput {
  sessionId: string;
  visitorId: string;
  eventType: ViewEventType;
  target?: string;
}

/** Enriched event produced to Kafka (server-derived fields added). */
export interface ViewEvent {
  document_id: string;
  share_link_id: string;
  session_id: string;
  visitor_id: string;
  user_id: string;
  role: string;
  event_type: ViewEventType;
  target: string;
  doc_type: string;
  user_agent: string;
  timestamp: string; // 'YYYY-MM-DD HH:MM:SS' (StarRocks DATETIME)
}

export interface MetricSeriesPoint {
  date: string; // 'YYYY-MM-DD'
  value: number;
}

export interface ShareLinkBreakdown {
  shareLinkId: string;
  views: number;
  uniqueVisitors: number;
  // Enriched by the controller from Postgres (`ShareLink` has no `name`
  // column, so links are labelled by role/creator/date). Absent when the link
  // has since been deleted — the dashboard falls back to the raw id.
  role?: string;
  createdAt?: string; // ISO 8601
  creator?: string; // creator username
}

export interface TargetBreakdown {
  target: string;
  views: number;
}

export interface DocumentAnalytics {
  enabled: boolean;
  totalViews: number;
  uniqueVisitors: number;
  returningVisitors: number;
  avgDwellSeconds: number;
  viewsByDay: MetricSeriesPoint[];
  /** Opens by signed-in workspace members in the editor
   * (`share_link_id = ''`). Included in `totalViews` too. */
  memberViews: number;
  /** Distinct members behind `memberViews` (one pseudonymous `visitor_id` each). */
  memberUniqueViewers: number;
  /** Share-link opens only; member views (`share_link_id = ''`) excluded. */
  byShareLink: ShareLinkBreakdown[];
  byTarget: TargetBreakdown[];
}

/** One document's roll-up within a workspace analytics view. `title` and
 * `canManage` are filled by the controller from Postgres; the warehouse only
 * knows `documentId`.
 *
 * `canManage` is the per-document manager predicate the *detail* endpoint
 * enforces (`GET /documents/:id/analytics`). The workspace roll-up is
 * member-gated, so without it the client cannot tell which rows it may drill
 * into and would link every row into a 403. */
export interface DocumentBreakdown {
  documentId: string;
  title: string;
  views: number;
  uniqueVisitors: number;
  canManage: boolean;
}

export interface SourceTotals {
  views: number;
  uniqueVisitors: number;
}

export interface SourceSeriesPoint {
  date: string; // 'YYYY-MM-DD'
  members: number;
  shareLinks: number;
}

export interface KeyedViews {
  key: string;
  views: number;
}

/** Workspace roll-up (`docs/design/workspace-analytics-tabs.md` § Overview).
 * Totals, `viewsByDay` and `byDocument` count both sources — member opens
 * (`share_link_id = ''`) and share-link opens. */
export interface WorkspaceAnalytics {
  enabled: boolean;
  totalViews: number;
  uniqueVisitors: number;
  viewsByDay: MetricSeriesPoint[];
  byDocument: DocumentBreakdown[];
  bySource: {
    members: SourceTotals;
    shareLinks: SourceTotals;
  };
  viewsByDayBySource: SourceSeriesPoint[];
  /** Share-link opens only. */
  audience: {
    /** Opens by a signed-in viewer (`user_id != ''`). */
    signedIn: number;
    /** Opens without a session (`user_id = ''`). */
    anonymous: number;
    /** Opens by coarse browser family (`user_agent`). */
    byBrowser: KeyedViews[];
  };
  /** Opens by document type, both sources. */
  byDocType: KeyedViews[];
}
