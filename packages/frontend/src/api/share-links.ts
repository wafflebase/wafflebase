import { documentsApiMessages } from "./documents.messages";
import { fetchWithAuth } from "./auth";
import { assertOk, HttpError } from "./http-error";
import { seg } from "./url";

/**
 * The URL a share token resolves to. One definition, so the Copy button, the
 * native share sheet and the QR code cannot hand out different links.
 *
 * It is a backend URL (docs/design/share-link-previews.md): a static frontend
 * host cannot vary its HTML per token, so link-preview crawlers would see no
 * title or thumbnail on `/shared/:token`. The backend serves them a card and
 * redirects people on to `/shared/:token`, which keeps working for every link
 * already handed out. With `VITE_SHARE_LINK_URL` it is that host's
 * `/<token>` (the backend's `PUBLIC_SHARE_URL`); else the backend's own
 * `/s/:token`.
 *
 * A relative backend URL (`/api`, a same-origin proxy) resolves against this
 * page. An empty one means the API is served at the root of this origin
 * behind a proxy that forwards only its own prefixes, so whether `/s/` reaches
 * the backend is unknowable from here: keep the SPA link. So does a router
 * basename: the backend redirects to `FRONTEND_URL/shared/:token`, and
 * `FRONTEND_URL` is an origin, so a sub-path deployment would land on a 404.
 */
export function shareLinkUrl(
  token: string,
  basename: string = import.meta.env.VITE_FRONTEND_BASENAME ?? "",
  backendUrl: string = import.meta.env.VITE_BACKEND_API_URL ?? "",
  shareUrl: string = import.meta.env.VITE_SHARE_LINK_URL ?? "",
): string {
  const encoded = encodeURIComponent(token);
  const prefix = basename.replace(/\/$/, "");
  const shareOrigin = httpOrigin(shareUrl);
  // This page's own origin serves no `/<token>` route (the SPA would 404), so
  // a share URL naming it is a misconfiguration; fall through.
  if (shareOrigin && shareOrigin !== window.location.origin && !prefix) {
    return `${shareOrigin}/${encoded}`;
  }
  const backend = backendUrl.trim();
  if (backend && !prefix) {
    const url = new URL(backend, window.location.origin);
    // A backend at the root of this very origin shares its paths with the
    // SPA, whose `/s/:id` is the sheet editor: `/s/<token>` would open a sheet.
    const atSpaRoot =
      url.origin === window.location.origin && url.pathname.replace(/\/+$/, "") === "";
    if (!atSpaRoot) {
      return `${url.href.replace(/\/+$/, "")}/s/${encoded}`;
    }
  }
  // The router is mounted under the basename (`App.tsx`), so a link without
  // it 404s on a sub-path deployment — and a printed QR cannot be re-copied.
  return `${window.location.origin}${prefix}/shared/${encoded}`;
}

/** The origin of an absolute http(s) URL, or null. */
function httpOrigin(value: string): string | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

export type ShareLink = {
  id: string;
  token: string;
  role: string;
  documentId: string;
  createdBy: number;
  createdAt: string;
  expiresAt: string | null;
};

export type ResolvedShareLink = {
  documentId: string;
  role: string;
  title: string;
  type:
    | "sheet"
    | "doc"
    | "slides"
    | "pdf"
    | "note"
    | "board"
    | "form"
    | "image"
    | "file";
};

/**
 * The caller's share-link capabilities for a document, resolved server-side
 * from workspace ownership + document authorship (see docs/design/sharing.md).
 */
export type ShareLinkPermissions = {
  /** Workspace owner or document author — may create `editor` links. */
  canCreateEditorLink: boolean;
};

/**
 * A listed share link, annotated server-side with whether the caller may
 * revoke it (manager of the document, or its creator).
 */
export type ShareLinkListItem = ShareLink & {
  canDelete: boolean;
};

export type ShareLinksResponse = {
  links: ShareLinkListItem[];
  permissions: ShareLinkPermissions;
};

/**
 * Creates share link.
 */
export async function createShareLink(
  documentId: string,
  role: string,
  expiration: string | null
): Promise<ShareLink> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/documents/${seg(documentId)}/share-links`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role, expiration }),
    }
  );
  await assertOk(response, documentsApiMessages().createShareLinkFailed);
  return response.json();
}

/**
 * Returns share links.
 */
export async function getShareLinks(
  documentId: string
): Promise<ShareLinksResponse> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/documents/${seg(documentId)}/share-links`
  );
  await assertOk(response, documentsApiMessages().loadShareLinksFailed);
  return response.json();
}

/**
 * Deletes share link.
 */
export async function deleteShareLink(id: string): Promise<void> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/share-links/${seg(id)}`,
    { method: "DELETE" }
  );
  await assertOk(response, documentsApiMessages().revokeShareLinkFailed);
}

/**
 * Revokes several of a workspace's share links in one request (workspace
 * owner only). Ids already gone or outside the workspace are skipped, so
 * `revoked` may be below `ids.length`.
 */
export async function revokeWorkspaceShareLinks(
  workspaceId: string,
  ids: string[]
): Promise<{ revoked: number }> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/workspaces/${seg(workspaceId)}/share-links/revoke`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    }
  );
  await assertOk(response, documentsApiMessages().revokeShareLinksFailed);
  return response.json();
}

/**
 * Resolves share link.
 *
 * POST with the token in the body, not in the path, so this access-granting
 * token stays out of request URLs and the access logs of everything between
 * the visitor and the backend — the same reason `fetchYorkieShareToken` posts
 * it. That matters more here than for a one-shot lookup: `SharedDocumentByToken`
 * re-resolves on an interval and on tab focus, so a path segment would write
 * the live credential into those logs once a minute per open tab for as long
 * as the document stays open.
 */
export async function resolveShareLink(
  token: string
): Promise<ResolvedShareLink> {
  const response = await fetch(
    `${import.meta.env.VITE_BACKEND_API_URL}/share-links/resolve`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    }
  );
  await assertOk(response, documentsApiMessages().invalidShareLink, {
    statusMessages: {
      410: documentsApiMessages().shareLinkExpired,
    },
  });
  return response.json();
}

/**
 * Did a failed {@link resolveShareLink} carry the server's *verdict* on the
 * link — revoked, expired, or never valid — as opposed to the request never
 * reaching an answer at all?
 *
 * A caller that re-resolves its token on an interval (`SharedDocumentByToken`)
 * has to tell the two apart before it acts. Only a verdict may evict a live
 * editing session: react-query keeps its last good `data` while reporting
 * `error` for every subsequent background refetch failure, so treating any
 * error as fatal tore the editor down — losing whatever had not synced — on
 * the first laptop sleep, flaky network or backend restart that outlasted the
 * retry. A 5xx, a rate-limit, a timeout, and the `TypeError` `fetch()` throws
 * when it cannot connect all say nothing about the link.
 *
 * Enumerated from what the handler actually answers rather than taken as "any
 * 4xx that is not a timeout or a rate-limit". `POST /share-links/resolve`
 * is unauthenticated and its only failures are
 * `ShareLinkService.findByToken`'s: `404` (revoked, or never existed) and
 * `410` (expired). Every other 4xx on that request came from something in
 * front of the handler — an auth proxy, a WAF, a CDN, a redeploy answering the
 * wrong route — and is a request that never reached an answer, which is
 * exactly the class this predicate exists to keep out. A `401`/`403` in
 * particular is *not* a verdict here: there is nothing to be unauthorized
 * for. A proxy that answers `404` is still indistinguishable from a revoked
 * link, which is inherent; narrowing removes the cases where it is not.
 */
const SHARE_LINK_VERDICT_STATUSES = new Set([
  404, // revoked, or never existed
  410, // expired
]);

export function isRevokedShareLinkError(error: unknown): boolean {
  return (
    error instanceof HttpError && SHARE_LINK_VERDICT_STATUSES.has(error.status)
  );
}

/**
 * `useQuery`'s `retry` for the periodic re-resolve: try a failed resolve once
 * more, unless the server has already given its verdict on the link.
 *
 * Retrying a `404`/`410` only re-asks a question that has been answered, and
 * delays closing a view whose authority is gone. Retrying anything else once
 * absorbs the single-request blip that is by far the common case, and the
 * `refetchInterval` keeps trying after that.
 */
export function shouldRetryShareLinkResolve(
  failureCount: number,
  error: unknown,
): boolean {
  return !isRevokedShareLinkError(error) && failureCount < 1;
}

/**
 * Must a failed resolve close the shared-document view?
 *
 * This is the composition {@link isRevokedShareLinkError} exists for, split
 * out of `SharedDocumentByToken` so it can be tested without mounting the
 * editor and every provider under it. Two conjuncts, each load-bearing:
 *
 * - `!resolved` — the link never resolved *once*, so there is no session to
 *   protect and no authority to present. Any failure closes the view,
 *   transient or not; the alternative is a blank frame with no explanation.
 * - `isRevokedShareLinkError(error)` — the link did resolve, so a live
 *   session may be holding edits that have not synced. Only the server's
 *   verdict may evict it. A background refetch that fails while `resolved`
 *   still holds the last good link (a closed laptop lid, a backend restart)
 *   leaves that session alone.
 *
 * Collapsing this to `Boolean(error)` was the original bug; dropping
 * `!resolved` is the opposite one, and would leave a link that never resolved
 * at all rendering nothing. `share-links.test.ts` covers both directions.
 */
export function isShareLinkResolveFatal(
  error: unknown,
  resolved: unknown,
): boolean {
  return Boolean(error) && (!resolved || isRevokedShareLinkError(error));
}
