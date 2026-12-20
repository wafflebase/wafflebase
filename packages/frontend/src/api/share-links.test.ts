import { describe, it, expect, afterEach, vi } from "vitest";

vi.mock("@/api/auth", () => ({ fetchWithAuth: vi.fn() }));

import { fetchWithAuth } from "@/api/auth";
import {
  revokeWorkspaceShareLinks,
  shareLinkUrl,
  isRevokedShareLinkError,
  isShareLinkResolveFatal,
  shouldRetryShareLinkResolve,
  type ResolvedShareLink,
} from "@/api/share-links";
import { HttpError } from "@/api/http-error";

/**
 * `SharedDocumentByToken` re-resolves its token on an interval, so it now has
 * to tell two kinds of failure apart. `useQuery` keeps its last good `data`
 * while reporting `error` for every background refetch failure, so treating
 * any error as fatal tore a live editing session down on the first outage
 * that outlasted the retry — losing whatever had not synced.
 */
describe("isRevokedShareLinkError", () => {
  it("treats the server's verdict on the link as fatal", () => {
    // The only two the resolve handler produces: 404 revoked or never
    // existed, 410 expired (`ShareLinkService.findByToken`).
    for (const status of [404, 410]) {
      expect(isRevokedShareLinkError(new HttpError("gone", status))).toBe(true);
    }
  });

  it("does not evict a live session for a request that got no answer", () => {
    // The `TypeError` `fetch()` throws when it cannot connect.
    expect(isRevokedShareLinkError(new TypeError("Failed to fetch"))).toBe(
      false,
    );
    for (const status of [408, 429, 500, 502, 503, 504]) {
      expect(isRevokedShareLinkError(new HttpError("nope", status))).toBe(
        false,
      );
    }
  });

  it("does not evict a live session for a 4xx the handler never returns", () => {
    // These come from something in front of the handler — an auth proxy, a
    // WAF, a CDN, a redeploy answering the wrong route — and say nothing
    // about the link. Treating them as a verdict tore down a live editing
    // session AND stopped the retry, which is the failure this predicate
    // exists to avoid.
    for (const status of [400, 401, 403, 405, 413, 431, 451]) {
      expect(isRevokedShareLinkError(new HttpError("nope", status))).toBe(
        false,
      );
    }
  });

  it("is false for a non-error value", () => {
    expect(isRevokedShareLinkError(undefined)).toBe(false);
    expect(isRevokedShareLinkError(null)).toBe(false);
    expect(isRevokedShareLinkError("404")).toBe(false);
  });
});

/**
 * The predicate above is only half of the safety property. What actually
 * decides whether a live editing session survives is how
 * `SharedDocumentByToken` *composes* it with the last good `resolved`, and
 * with `useQuery`'s retry budget. Those two expressions are the whole of the
 * `useState`/`useEffect` → 60-second-refetch rewrite's risk surface, so they
 * are covered here directly rather than through a mounted component.
 */
const resolvedLink: ResolvedShareLink = {
  documentId: "doc-1",
  role: "editor",
  title: "Q3 plan",
  type: "doc",
};

// The two failures the resolve handler produces, and the two it never does.
const verdict = new HttpError("gone", 404);
const expired = new HttpError("gone", 410);
const offline = new TypeError("Failed to fetch");
const restarting = new HttpError("bad gateway", 502);

describe("isShareLinkResolveFatal", () => {
  it("keeps a live session through a refetch failure with no verdict", () => {
    // The reachable case: an editor link is open with unsynced edits and the
    // lid closes for three minutes. Two interval refetches fail, so `error`
    // is set while `resolved` still holds the last good link. Evicting here
    // would discard the edits — this is what the `!resolved` conjunct and
    // the verdict predicate exist to prevent together.
    for (const err of [offline, restarting]) {
      expect(isShareLinkResolveFatal(err, resolvedLink)).toBe(false);
    }
  });

  it("closes a live session when the server gives its verdict", () => {
    for (const err of [verdict, expired]) {
      expect(isShareLinkResolveFatal(err, resolvedLink)).toBe(true);
    }
  });

  it("closes a link that never resolved, whatever the failure was", () => {
    // The discriminating case for the `!resolved` conjunct: with it dropped,
    // `fatal` would be `isRevokedShareLinkError(error)` alone and a first
    // resolve that failed on a network error would render neither the
    // "Link unavailable" message nor an editor — a blank frame with no
    // explanation. `undefined` is what `useQuery` reports as `data` before
    // any success.
    for (const err of [offline, restarting, verdict, expired]) {
      expect(isShareLinkResolveFatal(err, undefined)).toBe(true);
    }
  });

  it("is never fatal without an error", () => {
    // Guards against the collapse to `Boolean(error)`'s mirror image: the
    // pre-resolve render (`isLoading` handles it) and every successful
    // refetch must both fall through to the editor.
    expect(isShareLinkResolveFatal(undefined, resolvedLink)).toBe(false);
    expect(isShareLinkResolveFatal(null, resolvedLink)).toBe(false);
    expect(isShareLinkResolveFatal(undefined, undefined)).toBe(false);
  });
});

describe("shouldRetryShareLinkResolve", () => {
  it("retries a failure that carries no verdict exactly once", () => {
    for (const err of [offline, restarting]) {
      expect(shouldRetryShareLinkResolve(0, err)).toBe(true);
      expect(shouldRetryShareLinkResolve(1, err)).toBe(false);
    }
  });

  it("never retries the server's verdict", () => {
    // Re-asking an answered question only delays closing a view whose
    // authority is gone.
    for (const err of [verdict, expired]) {
      expect(shouldRetryShareLinkResolve(0, err)).toBe(false);
    }
  });
});

describe("shareLinkUrl", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // The backend's `PUBLIC_SHARE_URL` host answers `/<token>` as `/s/<token>`.
  describe("with a share link URL", () => {
    it("is the share host's root path, ahead of the backend URL", () => {
      expect(
        shareLinkUrl("abc", "", "https://api.example.com", "https://share.example.com/"),
      ).toBe("https://share.example.com/abc");
    });

    it("encodes the token", () => {
      expect(shareLinkUrl("a/b?c", "", "", "https://share.example.com")).toBe(
        "https://share.example.com/a%2Fb%3Fc",
      );
    });

    it("ignores a value that is not an absolute http(s) URL", () => {
      for (const share of ["share.example.com", "/s", "javascript:alert(1)"]) {
        expect(shareLinkUrl("abc", "", "https://api.example.com", share)).toBe(
          "https://api.example.com/s/abc",
        );
      }
    });

    it("ignores a share URL naming this page's own origin", () => {
      expect(
        shareLinkUrl("abc", "", "https://api.example.com", window.location.origin),
      ).toBe("https://api.example.com/s/abc");
    });

    it("keeps the SPA link under a router basename", () => {
      expect(shareLinkUrl("abc", "/app", "", "https://share.example.com")).toBe(
        `${window.location.origin}/app/shared/abc`,
      );
    });

    it("defaults to VITE_SHARE_LINK_URL", () => {
      vi.stubEnv("VITE_SHARE_LINK_URL", "https://share.example.com");
      vi.stubEnv("VITE_BACKEND_API_URL", "https://api.example.com");
      vi.stubEnv("VITE_FRONTEND_BASENAME", "");
      expect(shareLinkUrl("abc")).toBe("https://share.example.com/abc");
    });
  });

  // docs/design/share-link-previews.md: the backend's `/s/:token` is what
  // link-preview crawlers can read; it sends people on to `/shared/:token`.
  describe("with a backend URL", () => {
    it("is the backend's preview route", () => {
      expect(shareLinkUrl("abc", "", "https://api.example.com")).toBe(
        "https://api.example.com/s/abc",
      );
    });

    it("keeps a path prefix and drops a trailing slash", () => {
      expect(shareLinkUrl("abc", "", "https://example.com/api/")).toBe(
        "https://example.com/api/s/abc",
      );
    });

    it("resolves a relative backend URL against this origin", () => {
      expect(shareLinkUrl("abc", "", "/api")).toBe(
        `${window.location.origin}/api/s/abc`,
      );
    });

    it("encodes the token", () => {
      expect(shareLinkUrl("a/b?c", "", "https://api.example.com")).toBe(
        "https://api.example.com/s/a%2Fb%3Fc",
      );
    });

    // On the SPA's own origin `/s/:id` is the sheet editor route.
    it("keeps the SPA link when the backend is this origin's root", () => {
      for (const backend of [window.location.origin, `${window.location.origin}/`, "/"]) {
        expect(shareLinkUrl("abc", "", backend)).toBe(
          `${window.location.origin}/shared/abc`,
        );
      }
    });

    // The backend redirects to `FRONTEND_URL/shared/:token`, and
    // `FRONTEND_URL` is an origin: on a sub-path deployment that is a 404.
    it("keeps the SPA link under a router basename", () => {
      expect(shareLinkUrl("abc", "/app/", "https://api.example.com")).toBe(
        `${window.location.origin}/app/shared/abc`,
      );
    });

    // Every production call site omits the optional arguments, so the
    // default is the path that actually ships.
    it("defaults to VITE_BACKEND_API_URL", () => {
      vi.stubEnv("VITE_SHARE_LINK_URL", "");
      vi.stubEnv("VITE_BACKEND_API_URL", "https://api.example.com");
      vi.stubEnv("VITE_FRONTEND_BASENAME", "");
      expect(shareLinkUrl("abc")).toBe("https://api.example.com/s/abc");
    });
  });

  // With no backend URL the API sits at the root of this origin behind a
  // proxy that may not forward `/s/`, so the SPA route is the safe link.
  describe("without a backend URL", () => {
    it("is the share route on this origin", () => {
      expect(shareLinkUrl("abc", "", "")).toBe(
        `${window.location.origin}/shared/abc`,
      );
    });

    it("keeps the router basename, with or without a trailing slash", () => {
      // Copy and the QR code both hand this out; without the basename a
      // sub-path deployment links to a 404.
      for (const base of ["/app", "/app/"]) {
        expect(shareLinkUrl("abc", base, "")).toBe(
          `${window.location.origin}/app/shared/abc`,
        );
      }
    });

    it("defaults to the same env var the router is mounted under", () => {
      // `App.tsx` mounts `<Router basename={import.meta.env
      // .VITE_FRONTEND_BASENAME}>`; reading a different key here would hand
      // out links to a route this deployment does not serve.
      vi.stubEnv("VITE_BACKEND_API_URL", "");
      vi.stubEnv("VITE_FRONTEND_BASENAME", "/app/");
      expect(shareLinkUrl("abc")).toBe(
        `${window.location.origin}/app/shared/abc`,
      );
    });

    it("defaults to no basename on a root-mounted deployment", () => {
      // The `?? ""` fallbacks. Without them an unset env var would
      // interpolate as the literal "undefined" and every link would 404.
      vi.stubEnv("VITE_BACKEND_API_URL", undefined);
      vi.stubEnv("VITE_FRONTEND_BASENAME", undefined);
      expect(shareLinkUrl("abc")).toBe(`${window.location.origin}/shared/abc`);
      expect(shareLinkUrl("abc")).not.toContain("undefined");
    });
  });
});

describe("revokeWorkspaceShareLinks", () => {
  afterEach(() => {
    vi.mocked(fetchWithAuth).mockReset();
    vi.unstubAllEnvs();
  });

  it("POSTs the ids to the workspace's bulk revoke route", async () => {
    vi.stubEnv("VITE_BACKEND_API_URL", "https://api.example.com");
    vi.mocked(fetchWithAuth).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ revoked: 2 }),
    } as Response);

    const res = await revokeWorkspaceShareLinks("ws/1", ["l1", "l2"]);

    expect(res).toEqual({ revoked: 2 });
    const [url, init] = vi.mocked(fetchWithAuth).mock.calls[0];
    expect(url).toBe(
      "https://api.example.com/workspaces/ws%2F1/share-links/revoke",
    );
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init!.body as string)).toEqual({ ids: ["l1", "l2"] });
  });

  it("throws when the server refuses", async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue({
      ok: false,
      status: 404,
      headers: new Headers(),
      json: async () => ({}),
      text: async () => "",
    } as Response);

    await expect(revokeWorkspaceShareLinks("ws-1", ["l1"])).rejects.toThrow();
  });
});
