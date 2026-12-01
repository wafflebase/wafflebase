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
 * Stops this device receiving the signed-in user's pushes. Called on sign-out
 * while the session still exists; failure is swallowed, since signing out
 * must not depend on it.
 */
export async function unregisterPushDevice(token: string): Promise<void> {
  try {
    await fetch(`${base()}/${encodeURIComponent(token)}`, {
      method: "DELETE",
      credentials: "include",
    });
  } catch {
    // Best effort: the server drops the token anyway once APNs reports it
    // dead, or when another account registers it on this device.
  }
}
