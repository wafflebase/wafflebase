import { registerPushDevice, unregisterPushDevice } from "@/api/push-devices";

/**
 * The APNs device token the iOS app hands the page it shows. The shell
 * (`packages/desktop`) sets `window.__WAFFLEBASE_APNS__` and dispatches
 * `wafflebase:apns-token` with the same value, again after every page load,
 * once the app has a token and the window is on the server's frontend.
 *
 * Both, because the page may start before or after the app has a token: a
 * page that was already running hears the event, and one that loads later
 * finds the global.
 */
export interface ApnsToken {
  /** Lowercase hex. */
  token: string;
  /** "sandbox" for a debug build of the app, "production" otherwise. */
  environment: "sandbox" | "production";
}

export const APNS_TOKEN_EVENT = "wafflebase:apns-token";

declare global {
  interface Window {
    __WAFFLEBASE_APNS__?: unknown;
  }
}

/** Mirrors the backend's `DEVICE_TOKEN_PATTERN`. */
const TOKEN_PATTERN = /^(?:[0-9a-f]{2}){8,100}$/;

/**
 * The value as a token, or null. The global is writable by anything on the
 * page, so it is checked rather than trusted to have the contract's shape.
 */
export function parseApnsToken(value: unknown): ApnsToken | null {
  if (!value || typeof value !== "object") return null;
  const { token, environment } = value as Record<string, unknown>;
  if (typeof token !== "string") return null;
  const normalized = token.toLowerCase();
  if (!TOKEN_PATTERN.test(normalized)) return null;
  if (environment !== "sandbox" && environment !== "production") return null;
  return { token: normalized, environment };
}

/** The token this page was handed, if any. */
export function currentApnsToken(): ApnsToken | null {
  if (typeof window === "undefined") return null;
  return parseApnsToken(window.__WAFFLEBASE_APNS__);
}

/** The last token this page registered, so a repeat hand-off costs nothing. */
let registered: string | null = null;

async function register(device: ApnsToken): Promise<void> {
  const key = `${device.token}:${device.environment}`;
  if (registered === key) return;
  registered = key;
  // A failed registration is retried by the next hand-off rather than
  // remembered as done.
  if (!(await registerPushDevice(device)) && registered === key) {
    registered = null;
  }
}

/**
 * Registers this device for the signed-in user whenever the app hands the
 * page a token. Returns the cleanup. Call only while signed in.
 */
export function startPushRegistration(): () => void {
  const initial = currentApnsToken();
  if (initial) void register(initial);

  const onToken = (event: Event) => {
    const device = parseApnsToken((event as CustomEvent<unknown>).detail);
    if (device) void register(device);
  };
  window.addEventListener(APNS_TOKEN_EVENT, onToken);
  return () => window.removeEventListener(APNS_TOKEN_EVENT, onToken);
}

/**
 * Called on sign-out, before the session ends: the device stops receiving
 * this user's pushes. A no-op outside the iOS app. Never throws, and settles
 * within `UNREGISTER_TIMEOUT_MS` (`api/push-devices.ts`) however the server
 * behaves, so callers can await it on the way out.
 */
export async function unregisterCurrentPushDevice(): Promise<void> {
  const device = currentApnsToken();
  registered = null;
  if (device) await unregisterPushDevice(device.token);
}
