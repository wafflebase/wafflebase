/**
 * The page's half of the iOS share extension's sign-in
 * (`docs/design/ios-share-extension.md`). The extension runs in its own
 * process and cannot read the app's httpOnly cookies, so the shell asks the
 * signed-in page, after a page load, to mint it a share token:
 *
 *   return await window.__WAFFLEBASE_SHARE__?.mintToken(deviceId) ?? null
 *
 * The global exists only while signed in, so a page on `/login` or a public
 * route answers null. Outside the iOS app nothing calls it.
 */
const base = () => `${import.meta.env.VITE_BACKEND_API_URL}/auth/share-tokens`;

/** What `POST /auth/share-tokens` answers. */
export interface MintedShareToken {
  /** `wfs_…`, accepted by the `/share/*` routes only. */
  token: string;
  /** ISO 8601. */
  expiresAt: string;
}

/**
 * Mints the iOS share extension's token for this signed-in user and device.
 * The server revokes the user's earlier tokens for the same `deviceId`.
 * Resolves to null on any failure.
 *
 * Plain `fetch`, not `fetchWithAuth`: the iOS shell asks for this on its own
 * initiative, and an expired session must not turn it into a redirect to the
 * sign-in page. The shell asks again after the next page load.
 */
export async function mintShareToken(
  deviceId: string,
): Promise<MintedShareToken | null> {
  try {
    const res = await fetch(base(), {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId }),
    });
    if (!res.ok) return null;
    const { token, expiresAt } = (await res.json()) as Partial<MintedShareToken>;
    if (typeof token !== "string" || typeof expiresAt !== "string") return null;
    return { token, expiresAt };
  } catch {
    return null;
  }
}

/**
 * How long sign-out waits for the revoke before going ahead without it, the
 * same bound as the push unregister (`UNREGISTER_TIMEOUT_MS`).
 */
export const REVOKE_TIMEOUT_MS = 2000;

/**
 * Revokes this device's share tokens for the signed-in user. Called on
 * sign-out while the session still exists; best effort and bounded like
 * `unregisterPushDevice`, since signing out must not depend on it. A token
 * that survives a failed revoke still expires. Resolves to whether the
 * server confirmed it.
 */
export async function revokeShareToken(deviceId: string): Promise<boolean> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve();
    }, REVOKE_TIMEOUT_MS);
  });
  try {
    const res = await Promise.race([
      fetch(`${base()}/${encodeURIComponent(deviceId)}`, {
        method: "DELETE",
        credentials: "include",
        signal: controller.signal,
      }),
      deadline,
    ]);
    return res instanceof Response && res.ok;
  } catch {
    // Best effort: see above.
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** What `mintToken` resolves to; the shell stores it in the Keychain. */
export interface ShareTokenGrant {
  token: string;
  expiresAt: string;
  /** The backend API base this page talks to; the extension calls it. */
  backend: string;
  user: { name: string; email: string };
}

export interface ShareBridge {
  mintToken(deviceId: unknown): Promise<ShareTokenGrant | null>;
}

declare global {
  interface Window {
    __WAFFLEBASE_SHARE__?: ShareBridge;
  }
}

/** Where the device id is kept, so sign-out knows which tokens to revoke. */
export const SHARE_DEVICE_ID_KEY = "wafflebase.shareDeviceId";

/**
 * The API base the page already uses, absolute and without a trailing
 * slash. Its path is kept: a deployment that serves the API under a prefix
 * (`https://host/api`) serves `/share/*` there too. An empty base is the
 * page's own origin, as the page's relative requests resolve.
 */
export function backendBase(): string {
  const api = import.meta.env.VITE_BACKEND_API_URL ?? "";
  try {
    const url = new URL(api || "/", window.location.href);
    return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
  } catch {
    return api;
  }
}

function rememberDeviceId(deviceId: string): void {
  try {
    localStorage.setItem(SHARE_DEVICE_ID_KEY, deviceId);
  } catch {
    // Storage blocked: sign-out then cannot revoke, and the token expires.
  }
}

function storedDeviceId(): string | null {
  try {
    return localStorage.getItem(SHARE_DEVICE_ID_KEY);
  } catch {
    return null;
  }
}

function forgetDeviceId(): void {
  try {
    localStorage.removeItem(SHARE_DEVICE_ID_KEY);
  } catch {
    // Storage blocked: nothing was kept either.
  }
}

/**
 * Installs `window.__WAFFLEBASE_SHARE__` for the signed-in user and returns
 * the cleanup that removes it. `getUser` is read at mint time, so the
 * global never answers with a stale name. Call only while signed in.
 */
export function installShareBridge(
  getUser: () => { name: string; email: string },
): () => void {
  const bridge: ShareBridge = {
    async mintToken(deviceId) {
      // Called by native code, but the global is reachable by anything on
      // the page, so the argument is checked rather than trusted.
      if (typeof deviceId !== "string" || deviceId === "") return null;
      const minted = await mintShareToken(deviceId);
      if (!minted) return null;
      rememberDeviceId(deviceId);
      const { name, email } = getUser();
      return { ...minted, backend: backendBase(), user: { name, email } };
    },
  };
  window.__WAFFLEBASE_SHARE__ = bridge;
  return () => {
    if (window.__WAFFLEBASE_SHARE__ === bridge) {
      delete window.__WAFFLEBASE_SHARE__;
    }
  };
}

/**
 * Called on sign-out, before the session ends: the share extension's token
 * for this device stops working. A no-op unless this page minted one. Never
 * throws, and settles within `REVOKE_TIMEOUT_MS`. The device id is
 * forgotten only once the server confirms, so a revoke that failed is
 * tried again at the next sign-out.
 */
export async function revokeCurrentShareToken(): Promise<void> {
  const deviceId = storedDeviceId();
  if (deviceId && (await revokeShareToken(deviceId))) forgetDeviceId();
}
