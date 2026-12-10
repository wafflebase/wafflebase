import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as mysql from 'mysql2/promise';
import {
  DocumentAnalytics,
  DocumentBreakdown,
  KeyedViews,
  MetricSeriesPoint,
  SourceSeriesPoint,
  ShareLinkBreakdown,
  TargetBreakdown,
  WorkspaceAnalytics,
} from './analytics.types';

/** Parse Yorkie-style DSN `user:pass@tcp(host:port)/db` into a mysql2 config. */
function parseDSN(dsn: string): mysql.PoolOptions {
  const m = /^([^:]*):([^@]*)@tcp\(([^:]+):(\d+)\)\/(.+)$/.exec(dsn);
  // Never interpolate the DSN itself — it carries the warehouse password.
  if (!m) throw new Error('invalid StarRocks DSN');
  return {
    user: m[1],
    password: m[2],
    host: m[3],
    port: Number(m[4]),
    database: m[5],
    connectionLimit: 4,
    // StarRocks (MySQL protocol) returns DATE/DATETIME columns as JS Date
    // objects by default; keep them as strings so `DATE(timestamp)` in
    // viewsByDay maps cleanly to a 'YYYY-MM-DD' string.
    dateStrings: true,
  };
}

/**
 * StarRocks has no prepared statements — quote/escape values ourselves.
 *
 * StarRocks speaks the MySQL dialect, so delegate to `mysql2`'s own escaper
 * rather than re-deriving the rules: it already handles the cases a naive
 * quote-doubler misses (notably the backslash, which is itself an escape
 * character inside a MySQL string literal). Wrapped instead of passed to
 * `map()` directly — `escape`'s second parameter is `stringifyObjects`, which
 * an array index would silently fill.
 */
function sql(value: string): string {
  return mysql.escape(value);
}
function day(d: Date): string {
  return d.toISOString().slice(0, 10);
}
/** StarRocks DATETIME literal body, UTC — the shape ingest stamps events
 * with, so a cutoff compares like for like regardless of session time zone. */
function dateTime(d: Date): string {
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

/** mysql2's per-query timeout for the Realtime live count, and the deadline
 * for the whole call (pool acquisition included) a little past it. */
const LIVE_QUERY_TIMEOUT_MS = 2000;
const LIVE_CALL_DEADLINE_MS = 2500;

/** A member's editor open carries no share link; a share-link open always
 * does. This one predicate is the source split everywhere. */
const MEMBER = "share_link_id = ''";
const SHARE = "share_link_id != ''";

// Factories, not shared constants: the shapes nest arrays and objects, and
// a caller that mutated a shared one would corrupt every later response.
const emptyDocument = (): DocumentAnalytics => ({
  enabled: false,
  totalViews: 0,
  uniqueVisitors: 0,
  returningVisitors: 0,
  avgDwellSeconds: 0,
  viewsByDay: [],
  memberViews: 0,
  memberUniqueViewers: 0,
  byShareLink: [],
  byTarget: [],
});

const emptyWorkspace = (): WorkspaceAnalytics => ({
  enabled: false,
  totalViews: 0,
  uniqueVisitors: 0,
  viewsByDay: [],
  byDocument: [],
  bySource: {
    members: { views: 0, uniqueVisitors: 0 },
    shareLinks: { views: 0, uniqueVisitors: 0 },
  },
  viewsByDayBySource: [],
  audience: { signedIn: 0, anonymous: 0, byBrowser: [] },
  byDocType: [],
});

@Injectable()
export class AnalyticsWarehouseService implements OnModuleDestroy {
  private readonly logger = new Logger(AnalyticsWarehouseService.name);
  private pool: mysql.Pool | null = null;

  constructor(private readonly config: ConfigService) {
    const dsn = this.config.get<string>('WAFFLEBASE_STARROCKS_DSN');
    if (dsn) {
      try {
        this.pool = mysql.createPool(parseDSN(dsn));
      } catch (err) {
        this.logger.error(
          `invalid StarRocks DSN, disabling warehouse: ${String(err)}`,
        );
        this.pool = null;
      }
    }
  }

  isEnabled(): boolean {
    return this.pool !== null;
  }

  /** Pure query builder — unit-tested without a live StarRocks. */
  buildQueries(documentId: string, from: Date, to: Date) {
    const id = sql(documentId);
    const lo = sql(day(from));
    // Exclusive upper bound: the day AFTER `to`, so events stamped on the
    // `to` day itself (e.g. "today" in the default window) are included.
    const hi = sql(day(new Date(to.getTime() + 86400000)));
    const where = `document_id = ${id} AND timestamp >= ${lo} AND timestamp < ${hi}`;
    return {
      totalViews: `SELECT COUNT(*) AS c FROM view_events WHERE ${where} AND event_type = 'open';`,
      uniqueVisitors: `SELECT COUNT(DISTINCT visitor_id) AS c FROM view_events WHERE ${where} AND event_type = 'open';`,
      returningVisitors: `SELECT COUNT(*) AS c FROM (SELECT visitor_id FROM view_events WHERE ${where} AND event_type = 'open' GROUP BY visitor_id HAVING COUNT(DISTINCT session_id) > 1) t;`,
      // Only sessions with >1 event have a measurable dwell. Open-only sessions
      // (no heartbeat/close) span 0s and would drag the average toward zero, so
      // exclude them rather than report a misleadingly low mean.
      dwell: `SELECT AVG(dwell) AS c FROM (SELECT session_id, TIMESTAMPDIFF(SECOND, MIN(timestamp), MAX(timestamp)) AS dwell FROM view_events WHERE ${where} GROUP BY session_id HAVING COUNT(*) > 1) t;`,
      viewsByDay: `SELECT DATE(timestamp) AS d, COUNT(*) AS c FROM view_events WHERE ${where} AND event_type = 'open' GROUP BY d ORDER BY d ASC;`,
      memberViews: `SELECT COUNT(*) AS c FROM view_events WHERE ${where} AND event_type = 'open' AND ${MEMBER};`,
      // Member visitor_id is a server-derived per-person pseudonym
      // (member-visitor-id.ts), so this counts people.
      memberUniqueViewers: `SELECT COUNT(DISTINCT visitor_id) AS c FROM view_events WHERE ${where} AND event_type = 'open' AND ${MEMBER};`,
      byShareLink: `SELECT share_link_id AS k, COUNT(*) AS v, COUNT(DISTINCT visitor_id) AS u FROM view_events WHERE ${where} AND event_type = 'open' AND ${SHARE} GROUP BY share_link_id ORDER BY v DESC;`,
      byTarget: `SELECT target AS k, COUNT(*) AS v FROM view_events WHERE ${where} AND event_type = 'tabchange' GROUP BY target ORDER BY v DESC LIMIT 50;`,
    };
  }

  async getDocumentAnalytics(
    documentId: string,
    from: Date,
    to: Date,
  ): Promise<DocumentAnalytics> {
    if (!this.pool) return emptyDocument();
    const q = this.buildQueries(documentId, from, to);
    try {
      const [
        totalViews,
        uniqueVisitors,
        returningVisitors,
        dwell,
        viewsByDay,
        memberViews,
        memberUniqueViewers,
        byShareLink,
        byTarget,
      ] = await Promise.all([
        this.count(q.totalViews),
        this.count(q.uniqueVisitors),
        this.count(q.returningVisitors),
        this.count(q.dwell),
        this.series(q.viewsByDay),
        this.count(q.memberViews),
        this.count(q.memberUniqueViewers),
        this.shareLinkRows(q.byShareLink),
        this.targetRows(q.byTarget),
      ]);
      const avgDwellSeconds = Math.round(dwell);
      return {
        enabled: true,
        totalViews,
        uniqueVisitors,
        returningVisitors,
        avgDwellSeconds,
        viewsByDay,
        memberViews,
        memberUniqueViewers,
        byShareLink,
        byTarget,
      };
    } catch (err) {
      this.logger.error(`warehouse query failed: ${String(err)}`);
      return { ...emptyDocument(), enabled: true };
    }
  }

  /** Pure builder for the workspace roll-up — `documentIds` are escaped and
   * ORed into an IN (...) list. */
  buildWorkspaceQueries(documentIds: string[], from: Date, to: Date) {
    const ids = documentIds.map(sql).join(', ');
    const lo = sql(day(from));
    const hi = sql(day(new Date(to.getTime() + 86400000)));
    const where = `document_id IN (${ids}) AND timestamp >= ${lo} AND timestamp < ${hi}`;
    const opens = `${where} AND event_type = 'open'`;
    return {
      totalViews: `SELECT COUNT(*) AS c FROM view_events WHERE ${where} AND event_type = 'open';`,
      uniqueVisitors: `SELECT COUNT(DISTINCT visitor_id) AS c FROM view_events WHERE ${where} AND event_type = 'open';`,
      viewsByDay: `SELECT DATE(timestamp) AS d, COUNT(*) AS c FROM view_events WHERE ${where} AND event_type = 'open' GROUP BY d ORDER BY d ASC;`,
      byDocument: `SELECT document_id AS k, COUNT(*) AS v, COUNT(DISTINCT visitor_id) AS u FROM view_events WHERE ${where} AND event_type = 'open' GROUP BY document_id ORDER BY v DESC LIMIT 200;`,
      memberViews: `SELECT COUNT(*) AS c FROM view_events WHERE ${opens} AND ${MEMBER};`,
      memberUniqueVisitors: `SELECT COUNT(DISTINCT visitor_id) AS c FROM view_events WHERE ${opens} AND ${MEMBER};`,
      shareViews: `SELECT COUNT(*) AS c FROM view_events WHERE ${opens} AND ${SHARE};`,
      shareUniqueVisitors: `SELECT COUNT(DISTINCT visitor_id) AS c FROM view_events WHERE ${opens} AND ${SHARE};`,
      viewsByDayBySource: `SELECT DATE(timestamp) AS d, SUM(IF(${MEMBER}, 1, 0)) AS m, SUM(IF(${SHARE}, 1, 0)) AS s FROM view_events WHERE ${opens} GROUP BY d ORDER BY d ASC;`,
      signedIn: `SELECT COUNT(*) AS c FROM view_events WHERE ${opens} AND ${SHARE} AND user_id != '';`,
      anonymous: `SELECT COUNT(*) AS c FROM view_events WHERE ${opens} AND ${SHARE} AND user_id = '';`,
      byBrowser: `SELECT user_agent AS k, COUNT(*) AS v FROM view_events WHERE ${opens} AND ${SHARE} GROUP BY user_agent ORDER BY v DESC LIMIT 20;`,
      byDocType: `SELECT doc_type AS k, COUNT(*) AS v FROM view_events WHERE ${opens} GROUP BY doc_type ORDER BY v DESC LIMIT 20;`,
    };
  }

  /** Aggregate views across a workspace's documents. `documentIds` come from
   * Postgres (the workspace's docs); the caller enriches `byDocument` with
   * titles. Returns disabled/empty when the warehouse is off or the workspace
   * has no documents. */
  async getWorkspaceAnalytics(
    documentIds: string[],
    from: Date,
    to: Date,
  ): Promise<WorkspaceAnalytics> {
    // No warehouse → disabled. A configured warehouse with an empty workspace
    // is *enabled* with genuine zero metrics (not "analytics off").
    if (!this.pool) return emptyWorkspace();
    if (documentIds.length === 0) return { ...emptyWorkspace(), enabled: true };
    const q = this.buildWorkspaceQueries(documentIds, from, to);
    try {
      const [
        totalViews,
        uniqueVisitors,
        viewsByDay,
        byDocument,
        memberViews,
        memberUniqueVisitors,
        shareViews,
        shareUniqueVisitors,
        viewsByDayBySource,
        signedIn,
        anonymous,
        byBrowser,
        byDocType,
      ] = await Promise.all([
        this.count(q.totalViews),
        this.count(q.uniqueVisitors),
        this.series(q.viewsByDay),
        this.documentRows(q.byDocument),
        this.count(q.memberViews),
        this.count(q.memberUniqueVisitors),
        this.count(q.shareViews),
        this.count(q.shareUniqueVisitors),
        this.sourceSeries(q.viewsByDayBySource),
        this.count(q.signedIn),
        this.count(q.anonymous),
        this.keyedRows(q.byBrowser),
        this.keyedRows(q.byDocType),
      ]);
      return {
        enabled: true,
        totalViews,
        uniqueVisitors,
        viewsByDay,
        byDocument,
        bySource: {
          members: { views: memberViews, uniqueVisitors: memberUniqueVisitors },
          shareLinks: {
            views: shareViews,
            uniqueVisitors: shareUniqueVisitors,
          },
        },
        viewsByDayBySource,
        audience: { signedIn, anonymous, byBrowser },
        byDocType,
      };
    } catch (err) {
      this.logger.error(`workspace warehouse query failed: ${String(err)}`);
      return { ...emptyWorkspace(), enabled: true };
    }
  }

  /** Pure builder for the Realtime tab's live share-viewer count: distinct
   * share sessions with any event since `now - sinceSeconds` and no `close`
   * in that window. The cutoff is computed here, in UTC, rather than with
   * `NOW()`, whose value follows the StarRocks session time zone. Sessions
   * are keyed with their document so a reused client session id on two
   * documents counts twice, as two open views would. */
  buildLiveShareViewersQuery(
    documentIds: string[],
    sinceSeconds: number,
    now: Date,
  ): string {
    const ids = documentIds.map(sql).join(', ');
    const seconds = Math.max(0, Math.floor(sinceSeconds));
    const cutoff = sql(dateTime(new Date(now.getTime() - seconds * 1000)));
    return `SELECT COUNT(*) AS c FROM (SELECT document_id, session_id FROM view_events WHERE document_id IN (${ids}) AND ${SHARE} AND timestamp >= ${cutoff} GROUP BY document_id, session_id HAVING SUM(IF(event_type = 'close', 1, 0)) = 0) t;`;
  }

  /** Share-link viewers on these documents right now; `null` when there is
   * no warehouse to ask, or it does not answer in time (the Realtime tab then
   * hides the number). Bounded twice: the query itself carries a server-side
   * timeout, and the whole call — pool acquisition included — races a timer,
   * so a StarRocks that stops answering cannot stall the Realtime response. */
  async getLiveShareViewers(
    documentIds: string[],
    sinceSeconds = 120,
  ): Promise<number | null> {
    if (!this.pool) return null;
    if (documentIds.length === 0) return 0;
    const query = this.count(
      this.buildLiveShareViewersQuery(documentIds, sinceSeconds, new Date()),
      LIVE_QUERY_TIMEOUT_MS,
    ).catch((err: unknown) => {
      this.logger.error(`live share viewers query failed: ${String(err)}`);
      return null;
    });
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        this.logger.warn(
          `live share viewers query timed out after ${LIVE_CALL_DEADLINE_MS}ms`,
        );
        resolve(null);
      }, LIVE_CALL_DEADLINE_MS);
    });
    try {
      return await Promise.race([query, deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async count(query: string, timeout?: number): Promise<number> {
    const [rows] =
      timeout === undefined
        ? await this.pool!.query(query)
        : await this.pool!.query({ sql: query, timeout });
    const r = (rows as Array<{ c: number | null }>)[0];
    return r && r.c != null ? Number(r.c) : 0;
  }
  private async series(query: string): Promise<MetricSeriesPoint[]> {
    const [rows] = await this.pool!.query(query);
    return (rows as Array<{ d: string; c: number }>).map((r) => ({
      date: String(r.d).slice(0, 10),
      value: Number(r.c),
    }));
  }
  private async sourceSeries(query: string): Promise<SourceSeriesPoint[]> {
    const [rows] = await this.pool!.query(query);
    return (
      rows as Array<{ d: string; m: number | null; s: number | null }>
    ).map((r) => ({
      date: String(r.d).slice(0, 10),
      members: Number(r.m ?? 0),
      shareLinks: Number(r.s ?? 0),
    }));
  }
  private async keyedRows(query: string): Promise<KeyedViews[]> {
    const [rows] = await this.pool!.query(query);
    return (rows as Array<{ k: string; v: number }>).map((r) => ({
      key: String(r.k ?? ''),
      views: Number(r.v),
    }));
  }
  private async shareLinkRows(query: string): Promise<ShareLinkBreakdown[]> {
    const [rows] = await this.pool!.query(query);
    return (rows as Array<{ k: string; v: number; u: number }>).map((r) => ({
      shareLinkId: r.k,
      views: Number(r.v),
      uniqueVisitors: Number(r.u),
    }));
  }
  private async targetRows(query: string): Promise<TargetBreakdown[]> {
    const [rows] = await this.pool!.query(query);
    return (rows as Array<{ k: string; v: number }>).map((r) => ({
      target: r.k,
      views: Number(r.v),
    }));
  }
  private async documentRows(query: string): Promise<DocumentBreakdown[]> {
    const [rows] = await this.pool!.query(query);
    // `title` and `canManage` are filled by the controller from Postgres.
    return (rows as Array<{ k: string; v: number; u: number }>).map((r) => ({
      documentId: r.k,
      title: '',
      views: Number(r.v),
      uniqueVisitors: Number(r.u),
      canManage: false,
    }));
  }

  async onModuleDestroy(): Promise<void> {
    if (this.pool) {
      await this.pool.end().catch(() => undefined);
      this.pool = null;
    }
  }
}
