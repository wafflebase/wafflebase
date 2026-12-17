import { accountApiMessages } from "./account.messages";
import { fetchWithAuth } from "./auth";
import { assertOk } from "./http-error";
import { seg } from "./url";

const VISITOR_KEY = "wb_visitor_id";

export type ViewEventType = "open" | "heartbeat" | "tabchange" | "close";

/** One day's view count in a `viewsByDay` trend series. */
export interface MetricSeriesPoint {
  date: string; // 'YYYY-MM-DD'
  value: number;
}

export interface DocumentAnalytics {
  enabled: boolean;
  totalViews: number;
  uniqueVisitors: number;
  returningVisitors: number;
  avgDwellSeconds: number;
  /** Opens by signed-in workspace members (counted with the totals). */
  memberViews: number;
  /** Distinct members who opened it. */
  memberUniqueViewers: number;
  viewsByDay: MetricSeriesPoint[];
  byShareLink: {
    shareLinkId: string;
    views: number;
    uniqueVisitors: number;
    // Enriched from Postgres; absent when the share link has been deleted.
    role?: string;
    createdAt?: string;
    creator?: string;
  }[];
  byTarget: { target: string; views: number }[];
}

/**
 * Opaque random id. `crypto.randomUUID` only exists in secure contexts
 * (HTTPS/localhost); fall back so analytics never throws on plain-HTTP LAN
 * testing.
 */
function randomId(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Stable, opaque, per-browser id for returning-visitor counting (not PII). */
export function getVisitorId(): string {
  // localStorage access throws (SecurityError) when cookies are disabled or in
  // strict private-browsing modes; degrade to a per-call id rather than crash.
  try {
    let id = localStorage.getItem(VISITOR_KEY);
    if (!id) {
      id = randomId();
      localStorage.setItem(VISITOR_KEY, id);
    }
    return id;
  } catch {
    return randomId();
  }
}

/** Fresh id per visit; groups events for dwell-time computation. */
export function newSessionId(): string {
  return randomId();
}

interface SendInput {
  shareToken: string;
  sessionId: string;
  visitorId: string;
  eventType: ViewEventType;
  target?: string;
  /** Use sendBeacon on unload so the request survives page teardown. */
  beacon?: boolean;
}

const api = () => import.meta.env.VITE_BACKEND_API_URL;

/**
 * Posts one ingest payload, fire-and-forget; never throws into the render
 * path. Sent as text/plain: a CORS-safelisted content type, so both
 * sendBeacon and keepalive fetch skip the cross-origin preflight (which
 * sendBeacon cannot perform and which would otherwise reject the request).
 * The backend parses the string body as JSON. Both transports carry the
 * session cookie, which is how the member ingest's JwtAuthGuard knows the
 * viewer.
 */
function postEvents(url: string, body: unknown, beacon?: boolean): void {
  try {
    const payload = JSON.stringify(body);
    if (beacon && navigator.sendBeacon) {
      const queued = navigator.sendBeacon(
        url,
        new Blob([payload], { type: "text/plain" }),
      );
      // sendBeacon returns false when the browser refused to queue the beacon
      // (e.g. queue full); fall through to fetch in that case.
      if (queued) return;
    }
    void fetch(url, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "text/plain" },
      body: payload,
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // analytics must never break a view
  }
}

/** One share-link viewing event. Fire-and-forget. */
export function sendViewEvents(input: SendInput): void {
  postEvents(
    `${api()}/internal/analytics/view-events`,
    {
      shareToken: input.shareToken,
      events: [
        {
          sessionId: input.sessionId,
          visitorId: input.visitorId,
          eventType: input.eventType,
          target: input.target,
        },
      ],
    },
    input.beacon,
  );
}

interface MemberSendInput {
  documentId: string;
  sessionId: string;
  eventType: ViewEventType;
  target?: string;
  /** Use sendBeacon on unload so the request survives page teardown. */
  beacon?: boolean;
}

/**
 * One signed-in member's viewing event (docs/design/workspace-analytics-
 * tabs.md § Member view ingest). The server derives the viewer from the
 * session, so no `visitorId` is sent: it would tie this browser's
 * anonymous share-link visitor id to the signed-in person on the wire.
 * Fire-and-forget.
 */
export function sendMemberViewEvents(input: MemberSendInput): void {
  postEvents(
    `${api()}/internal/analytics/member-view-events`,
    {
      documentId: input.documentId,
      events: [
        {
          sessionId: input.sessionId,
          eventType: input.eventType,
          target: input.target,
        },
      ],
    },
    input.beacon,
  );
}

/**
 * "Record my document views". Null against a backend without the setting:
 * the menu hides it and nothing is recorded.
 */
export async function fetchRecordViews(): Promise<boolean | null> {
  const res = await fetchWithAuth(`${api()}/analytics/record-views`);
  if (res.status === 404) return null;
  await assertOk(res, accountApiMessages().loadAnalyticsSettingFailed);
  const body: { recordViews: boolean } = await res.json();
  return body.recordViews;
}

export async function setRecordViews(recordViews: boolean): Promise<boolean> {
  const res = await fetchWithAuth(`${api()}/analytics/record-views`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ recordViews }),
  });
  await assertOk(res, accountApiMessages().changeAnalyticsSettingFailed);
  const body: { recordViews: boolean } = await res.json();
  return body.recordViews;
}

export async function getDocumentAnalytics(
  documentId: string,
  range?: { from?: string; to?: string },
): Promise<DocumentAnalytics> {
  const qs = new URLSearchParams();
  if (range?.from) qs.set("from", range.from);
  if (range?.to) qs.set("to", range.to);
  const suffix = qs.toString() ? `?${qs}` : "";
  const res = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/documents/${seg(documentId)}/analytics${suffix}`,
  );
  await assertOk(res, accountApiMessages().loadDocumentAnalyticsFailed);
  return res.json();
}
