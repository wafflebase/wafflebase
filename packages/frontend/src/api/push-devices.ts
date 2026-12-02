import type { ApnsToken } from "@/lib/apns-token";

const base = () => `${import.meta.env.VITE_BACKEND_API_URL}/push/devices`;

/**
 * Tells the backend this signed-in user's pushes go to this device.
 * Idempotent on the server, so registering on every page load is fine.
 *
 * Plain `fetch`, not `fetchWithAuth`: this runs in the background on its own
 * initiative, and an expired session must not turn it into a redirect to the
 * sign-in page. The next page load registers again.
 */
export async function registerPushDevice(device: ApnsToken): Promise<boolean> {
  try {
    const res = await fetch(base(), {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: device.token,
        platform: "ios",
        environment: device.environment,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * How long sign-out (and Change server) waits for the unregister before
 * going ahead without it. Long enough for a healthy server to answer from a
 * phone on a slow network; short enough that a hung one is not noticed.
 */
export const UNREGISTER_TIMEOUT_MS = 2000;

/**
 * Stops this device receiving the signed-in user's pushes. Called on sign-out
 * while the session still exists; failure is swallowed, since signing out
 * must not depend on it.
 *
 * Bounded as well as best effort: the caller awaits this before ending the
 * session, so a server that accepts the request and never answers would
 * otherwise leave the sign-out button doing nothing. The request is aborted
 * at the deadline, and the race resolves at the same moment even if the
 * transport ignores the abort.
 */
export async function unregisterPushDevice(token: string): Promise<void> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve();
    }, UNREGISTER_TIMEOUT_MS);
  });
  try {
    await Promise.race([
      fetch(`${base()}/${encodeURIComponent(token)}`, {
        method: "DELETE",
        credentials: "include",
        signal: controller.signal,
      }),
      deadline,
    ]);
  } catch {
    // Best effort: the server drops the token anyway once APNs reports it
    // dead, or when another account registers it on this device.
  } finally {
    clearTimeout(timer);
  }
}
