import { ConfigService } from '@nestjs/config';
import * as mysql from 'mysql2/promise';
import { AnalyticsWarehouseService } from './analytics-warehouse.service';

function make(env: Record<string, string | undefined>) {
  const config = { get: (k: string) => env[k] } as unknown as ConfigService;
  return new AnalyticsWarehouseService(config);
}

describe('AnalyticsWarehouseService', () => {
  it('is disabled when DSN is unset and returns disabled payload', async () => {
    const svc = make({});
    expect(svc.isEnabled()).toBe(false);
    const res = await svc.getDocumentAnalytics(
      'doc-1',
      new Date('2026-07-01'),
      new Date('2026-07-17'),
    );
    expect(res.enabled).toBe(false);
    expect(res.totalViews).toBe(0);
  });

  it('does not throw on a malformed DSN and degrades to disabled', async () => {
    let svc: AnalyticsWarehouseService | undefined;
    expect(() => {
      svc = make({ WAFFLEBASE_STARROCKS_DSN: 'not-a-valid-dsn' });
    }).not.toThrow();
    expect(svc!.isEnabled()).toBe(false);
    const res = await svc!.getDocumentAnalytics(
      'doc-1',
      new Date('2026-07-01'),
      new Date('2026-07-17'),
    );
    expect(res.enabled).toBe(false);
    expect(res.totalViews).toBe(0);
  });

  it('interpolates the document id and date range, scoped to open events for views', () => {
    const svc = make({
      WAFFLEBASE_STARROCKS_DSN: 'root:@tcp(localhost:9030)/wafflebase',
    });
    const q = svc.buildQueries(
      'doc-1',
      new Date('2026-07-01T00:00:00Z'),
      new Date('2026-07-17T00:00:00Z'),
    );
    expect(q.totalViews).toContain("document_id = 'doc-1'");
    expect(q.totalViews).toContain("timestamp >= '2026-07-01'");
    // Upper bound is the day AFTER `to` (2026-07-17), so events stamped on
    // the `to` day itself are included (inclusive `to` day).
    expect(q.totalViews).toContain("timestamp < '2026-07-18'");
    expect(q.totalViews).toContain("event_type = 'open'");
    expect(q.dwell).toContain('session_id');
  });

  it('excludes single-event sessions from the dwell average', () => {
    const svc = make({
      WAFFLEBASE_STARROCKS_DSN: 'root:@tcp(localhost:9030)/wafflebase',
    });
    const q = svc.buildQueries(
      'doc-1',
      new Date('2026-07-01T00:00:00Z'),
      new Date('2026-07-17T00:00:00Z'),
    );
    // Open-only sessions span 0s; without this guard they drag the mean down.
    expect(q.dwell).toContain('HAVING COUNT(*) > 1');
  });

  it('escapes injection-hostile document ids in both builders', () => {
    const svc = make({
      WAFFLEBASE_STARROCKS_DSN: 'root:@tcp(localhost:9030)/wafflebase',
    });
    // Escaping itself is mysql2's (`mysql.escape`); this only pins that the
    // builders route ids through it, quote and trailing backslash alike — a
    // raw `'a\'` would escape the closing quote and spill into SQL.
    const hostile = "d'1\\";
    const escaped = mysql.escape(hostile);
    const q = svc.buildQueries(
      hostile,
      new Date('2026-07-01T00:00:00Z'),
      new Date('2026-07-17T00:00:00Z'),
    );
    expect(q.totalViews).toContain(`document_id = ${escaped}`);
    const ws = svc.buildWorkspaceQueries(
      [hostile],
      new Date('2026-07-01T00:00:00Z'),
      new Date('2026-07-17T00:00:00Z'),
    );
    expect(ws.totalViews).toContain(`document_id IN (${escaped})`);
  });

  it('builds a workspace roll-up with an escaped document_id IN list', () => {
    const svc = make({
      WAFFLEBASE_STARROCKS_DSN: 'root:@tcp(localhost:9030)/wafflebase',
    });
    const q = svc.buildWorkspaceQueries(
      ['d1', "d'2"],
      new Date('2026-07-01T00:00:00Z'),
      new Date('2026-07-17T00:00:00Z'),
    );
    expect(q.totalViews).toContain(
      `document_id IN ('d1', ${mysql.escape("d'2")})`,
    );
    expect(q.totalViews).toContain("timestamp < '2026-07-18'");
    // Unique visitors pair with views, so both are scoped to open events.
    expect(q.uniqueVisitors).toContain("event_type = 'open'");
    expect(q.byDocument).toContain('GROUP BY document_id');
  });

  it('is disabled only without a warehouse; an empty workspace is enabled', async () => {
    // No DSN -> genuinely disabled.
    const off = make({});
    const a = await off.getWorkspaceAnalytics(
      ['d1'],
      new Date('2026-07-01'),
      new Date('2026-07-17'),
    );
    expect(a.enabled).toBe(false);
    expect(a.byDocument).toEqual([]);

    // Configured warehouse but the workspace has no documents -> enabled with
    // genuine zero metrics (not "analytics off").
    const on = make({
      WAFFLEBASE_STARROCKS_DSN: 'root:@tcp(localhost:9030)/wafflebase',
    });
    const b = await on.getWorkspaceAnalytics(
      [],
      new Date('2026-07-01'),
      new Date('2026-07-17'),
    );
    expect(b.enabled).toBe(true);
    expect(b.totalViews).toBe(0);
    expect(b.byDocument).toEqual([]);
  });

  const DSN = {
    WAFFLEBASE_STARROCKS_DSN: 'root:@tcp(localhost:9030)/wafflebase',
  };
  const FROM = new Date('2026-07-01T00:00:00Z');
  const TO = new Date('2026-07-17T00:00:00Z');

  it('splits a document by source: member opens vs share links', () => {
    const q = make(DSN).buildQueries('doc-1', FROM, TO);
    expect(q.memberViews).toContain("share_link_id = ''");
    expect(q.memberViews).toContain("event_type = 'open'");
    expect(q.memberUniqueViewers).toContain('COUNT(DISTINCT visitor_id)');
    expect(q.memberUniqueViewers).toContain("share_link_id = ''");
    // Member opens carry no link; the per-link table must not grow a '' row.
    expect(q.byShareLink).toContain("share_link_id != ''");
    // Totals keep counting both sources.
    expect(q.totalViews).not.toContain('share_link_id');
  });

  it('builds the workspace source split, audience and doc-type queries', () => {
    const q = make(DSN).buildWorkspaceQueries(['d1'], FROM, TO);
    expect(q.totalViews).not.toContain('share_link_id');
    expect(q.memberViews).toContain("share_link_id = ''");
    expect(q.memberUniqueVisitors).toContain("share_link_id = ''");
    expect(q.shareViews).toContain("share_link_id != ''");
    expect(q.shareUniqueVisitors).toContain("share_link_id != ''");
    expect(q.viewsByDayBySource).toContain(
      "SUM(IF(share_link_id = '', 1, 0)) AS m",
    );
    expect(q.viewsByDayBySource).toContain(
      "SUM(IF(share_link_id != '', 1, 0)) AS s",
    );
    expect(q.viewsByDayBySource).toContain('GROUP BY d ORDER BY d ASC');
    // Audience is share-link opens only.
    for (const k of ['signedIn', 'anonymous', 'byBrowser'] as const) {
      expect(q[k]).toContain("share_link_id != ''");
      expect(q[k]).toContain("event_type = 'open'");
    }
    expect(q.signedIn).toContain("user_id != ''");
    expect(q.anonymous).toContain("user_id = ''");
    expect(q.byBrowser).toContain('GROUP BY user_agent');
    // Doc types count both sources.
    expect(q.byDocType).toContain('GROUP BY doc_type');
    expect(q.byDocType).not.toContain('share_link_id');
    // Every query stays inside the escaped id list and window.
    for (const sqlText of Object.values(q)) {
      expect(sqlText).toContain("document_id IN ('d1')");
      expect(sqlText).toContain("timestamp < '2026-07-18'");
    }
  });

  it('returns the full empty workspace shape when disabled', async () => {
    const res = await make({}).getWorkspaceAnalytics(['d1'], FROM, TO);
    expect(res).toEqual({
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
    const doc = await make({}).getDocumentAnalytics('d1', FROM, TO);
    expect(doc.memberViews).toBe(0);
    expect(doc.memberUniqueViewers).toBe(0);
  });

  it('builds the live share-viewer query: UTC cutoff, share sessions, no close', () => {
    const now = new Date('2026-07-17T12:00:00Z');
    const hostile = "d'1\\";
    const q = make(DSN).buildLiveShareViewersQuery(['d0', hostile], 120, now);
    expect(q).toContain(`document_id IN ('d0', ${mysql.escape(hostile)})`);
    expect(q).toContain("timestamp >= '2026-07-17 11:58:00'");
    expect(q).toContain("share_link_id != ''");
    expect(q).toContain('GROUP BY document_id, session_id');
    expect(q).toContain("HAVING SUM(IF(event_type = 'close', 1, 0)) = 0");
  });

  it('reports live share viewers as null without a warehouse, 0 for no documents', async () => {
    await expect(make({}).getLiveShareViewers(['d1'])).resolves.toBeNull();
    await expect(make(DSN).getLiveShareViewers([])).resolves.toBe(0);
  });

  /**
   * A warehouse whose pool answers each built query with rows distinct to
   * that query, so a mis-paired destructuring (two numbers swapped between
   * Promise.all and the response) shows up as a wrong field.
   */
  function withRows(
    svc: AnalyticsWarehouseService,
    built: Record<string, string>,
    rows: Record<string, unknown[]>,
  ) {
    const byQuery = new Map(
      Object.entries(built).map(([key, q]) => [q, rows[key]]),
    );
    const query = jest.fn((q: string) => {
      const r = byQuery.get(q);
      if (!r) throw new Error(`unexpected query: ${q}`);
      return Promise.resolve([r]);
    });
    (svc as unknown as { pool: unknown }).pool = { query };
    return query;
  }

  it('maps every workspace query result to its own field', async () => {
    const svc = make(DSN);
    const ids = ['d1', 'd2'];
    withRows(svc, svc.buildWorkspaceQueries(ids, FROM, TO), {
      totalViews: [{ c: 11 }],
      uniqueVisitors: [{ c: 12 }],
      viewsByDay: [{ d: '2026-07-10', c: 13 }],
      byDocument: [{ k: 'd1', v: 14, u: 15 }],
      memberViews: [{ c: 16 }],
      memberUniqueVisitors: [{ c: 17 }],
      shareViews: [{ c: 18 }],
      shareUniqueVisitors: [{ c: 19 }],
      viewsByDayBySource: [{ d: '2026-07-10', m: 20, s: 21 }],
      signedIn: [{ c: 22 }],
      anonymous: [{ c: 23 }],
      byBrowser: [{ k: 'Chrome', v: 24 }],
      byDocType: [{ k: 'sheet', v: 25 }],
    });
    await expect(svc.getWorkspaceAnalytics(ids, FROM, TO)).resolves.toEqual({
      enabled: true,
      totalViews: 11,
      uniqueVisitors: 12,
      viewsByDay: [{ date: '2026-07-10', value: 13 }],
      byDocument: [
        {
          documentId: 'd1',
          title: '',
          views: 14,
          uniqueVisitors: 15,
          canManage: false,
        },
      ],
      bySource: {
        members: { views: 16, uniqueVisitors: 17 },
        shareLinks: { views: 18, uniqueVisitors: 19 },
      },
      viewsByDayBySource: [{ date: '2026-07-10', members: 20, shareLinks: 21 }],
      audience: {
        signedIn: 22,
        anonymous: 23,
        byBrowser: [{ key: 'Chrome', views: 24 }],
      },
      byDocType: [{ key: 'sheet', views: 25 }],
    });
  });

  it('maps every document query result to its own field', async () => {
    const svc = make(DSN);
    withRows(svc, svc.buildQueries('d1', FROM, TO), {
      totalViews: [{ c: 31 }],
      uniqueVisitors: [{ c: 32 }],
      returningVisitors: [{ c: 33 }],
      dwell: [{ c: 34.4 }],
      viewsByDay: [{ d: '2026-07-10', c: 35 }],
      memberViews: [{ c: 36 }],
      memberUniqueViewers: [{ c: 37 }],
      byShareLink: [{ k: 'l1', v: 38, u: 39 }],
      byTarget: [{ k: 'tab-1', v: 40 }],
    });
    await expect(svc.getDocumentAnalytics('d1', FROM, TO)).resolves.toEqual({
      enabled: true,
      totalViews: 31,
      uniqueVisitors: 32,
      returningVisitors: 33,
      avgDwellSeconds: 34,
      viewsByDay: [{ date: '2026-07-10', value: 35 }],
      memberViews: 36,
      memberUniqueViewers: 37,
      byShareLink: [{ shareLinkId: 'l1', views: 38, uniqueVisitors: 39 }],
      byTarget: [{ target: 'tab-1', views: 40 }],
    });
  });

  it('reports live share viewers as null when the query fails', async () => {
    const svc = make(DSN);
    (svc as unknown as { pool: unknown }).pool = {
      query: jest.fn().mockRejectedValue(new Error('down')),
    };
    await expect(svc.getLiveShareViewers(['d1'])).resolves.toBeNull();
  });

  it('asks for live share viewers with a per-query timeout', async () => {
    const svc = make(DSN);
    const query = jest.fn().mockResolvedValue([[{ c: 3 }]]);
    (svc as unknown as { pool: unknown }).pool = { query };
    await expect(svc.getLiveShareViewers(['d1'])).resolves.toBe(3);
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({ timeout: 2000 }),
    );
  });

  // A StarRocks that stops answering (or a pool that never hands out a
  // connection) must not stall the Realtime response forever.
  it('gives up on live share viewers when the warehouse never answers', async () => {
    jest.useFakeTimers();
    try {
      const svc = make(DSN);
      (svc as unknown as { pool: unknown }).pool = {
        query: jest.fn(() => new Promise(() => undefined)),
      };
      const result = svc.getLiveShareViewers(['d1']);
      await jest.advanceTimersByTimeAsync(2500);
      await expect(result).resolves.toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});
