import { accountApiMessages } from "./account.messages";
import { User } from "@/types/users";
import { toast } from "sonner";
import { createSingleFlightRunner } from "./single-flight";
import { unregisterCurrentPushDevice } from "@/lib/apns-token";
import { revokeCurrentShareToken } from "./share-tokens";
import { isPrivatePath } from "@/lib/private-path";
import { loginPathFor } from "@/app/login/login-path";
import { adoptAccountLocale } from "@/lib/i18n/account-locale";

export class AuthExpiredError extends Error {
  constructor() {
    super("Session expired");
    this.name = "AuthExpiredError";
  }
}

/**
 * Returns true when the thrown error represents an expired auth session.
 */
export function isAuthExpiredError(error: unknown): error is AuthExpiredError {
  return error instanceof Error && error.name === "AuthExpiredError";
}

/**
 * The session check could not reach the backend at all: no response, as
 * opposed to a response saying "signed out". Told apart so the route guards
 * can say the app is offline instead of sending a signed-in user to the
 * sign-in page, which is what an unreachable server used to look like.
 */
export class BackendUnreachableError extends Error {
  constructor() {
    super("Could not reach the server");
    this.name = "BackendUnreachableError";
  }
}

export function isBackendUnreachableError(
  error: unknown,
): error is BackendUnreachableError {
  return error instanceof Error && error.name === "BackendUnreachableError";
}

/**
 * Runs a request, turning the `TypeError` that `fetch` rejects with when it
 * gets no response into `BackendUnreachableError`. Only the fetch call goes
 * in here, so a `TypeError` from anything else is not mistaken for one.
 */
async function reachBackend(request: () => Promise<Response>): Promise<Response> {
  try {
    return await request();
  } catch (error) {
    if (error instanceof TypeError) {
      throw new BackendUnreachableError();
    }
    throw error;
  }
}

type LogoutOptions = {
  redirect?: boolean;
  showSuccessToast?: boolean;
  suppressFailure?: boolean;
};

let isRedirecting = false;
let redirectRelease: ReturnType<typeof setTimeout> | null = null;

/**
 * How long a started redirect suppresses another one. Long enough to absorb
 * the burst of 401s a page full of concurrent requests produces, short enough
 * that a refused navigation is retryable on the very next request.
 */
const REDIRECT_LATCH_MS = 2000;

/**
 * Sends the browser to `path`, at most once per attempt.
 *
 * The latch exists to dedupe that burst, and it is released again on a timer
 * because this navigation is *refusable*: a `beforeunload` handler — the
 * unsaved-changes guard this app registers on a document with unsent edits —
 * makes the browser ask first, and the browser reports a refusal with no event
 * at all. The page simply keeps running. Latched permanently, one "Cancel" on
 * that prompt would turn session eviction off for the rest of the tab: every
 * later 401 would throw `AuthExpiredError` while silently leaving the user
 * sitting in an app whose session is gone.
 *
 * The timer is the inverse test. If the navigation commits, the page is torn
 * down and the callback never observably runs; if it is refused, the page
 * survives, the callback fires, and the next 401 asks again. (The prompt
 * blocks the main thread, so the callback lands just after the user answers
 * rather than while the dialog is up.)
 */
function redirectTo(path: string) {
  if (isRedirecting) return;
  isRedirecting = true;
  if (redirectRelease !== null) clearTimeout(redirectRelease);
  redirectRelease = setTimeout(() => {
    redirectRelease = null;
    isRedirecting = false;
  }, REDIRECT_LATCH_MS);
  window.location.href = path;
}

/**
 * Where a lapsed session sends the visitor. A cold load of a signed-in route
 * (an invite link, a document) reaches this 401 before `PrivateRoute` can
 * redirect, and this full navigation wins, so it carries the route along as
 * `returnTo` or the invite token is lost at sign-in. The router basename is
 * stripped: `returnTo` is a router path.
 */
function expiredLoginPath(): string {
  const { pathname, search, hash } = window.location;
  if (!isPrivatePath(pathname)) return "/login";
  const base = (import.meta.env.VITE_FRONTEND_BASENAME ?? "").replace(/\/+$/, "");
  const path =
    base && pathname.startsWith(base) ? pathname.slice(base.length) : pathname;
  return loginPathFor({ pathname: path || "/", search, hash });
}

const refreshSession = createSingleFlightRunner(async (): Promise<boolean> => {
  try {
    const res = await fetch(`${import.meta.env.VITE_BACKEND_API_URL}/auth/refresh`, {
      method: "POST",
      credentials: "include",
    });
    return res.ok;
  } catch {
    return false;
  }
});

/**
 * Logs out the user by making a POST request to the logout endpoint.
 * Throws an error if the request fails.
 */
export async function logout(options: LogoutOptions = {}): Promise<void> {
  const {
    redirect = true,
    showSuccessToast = true,
    suppressFailure = false,
  } = options;
  let res: Response | null = null;

  // Before the session ends, while the request can still say whose device
  // this is: a signed-out phone must stop showing this user's pushes, and
  // its share extension must stop posting as them. Both never throw and
  // give up after 2 s, and run side by side, so a hung server delays
  // sign-out by at most that, never blocks it.
  await Promise.all([unregisterCurrentPushDevice(), revokeCurrentShareToken()]);

  try {
    res = await fetch(`${import.meta.env.VITE_BACKEND_API_URL}/auth/logout`, {
      method: "POST",
      credentials: "include",
    });
  } catch (error) {
    if (!suppressFailure) {
      throw error;
    }
  }

  if (res && !res.ok && !suppressFailure) {
    throw new Error(accountApiMessages().signOutFailed);
  }

  if (showSuccessToast && res?.ok) {
    toast.success(accountApiMessages().signedOut);
  }

  if (redirect) {
    redirectTo("/");
  }
}

/**
 * Adopts the signed-in account's UI language in a browser that has none of
 * its own (it may reload the page once; see `adoptAccountLocale`). Every
 * session check goes through `fetchMe` or `fetchMeOptional`, so this covers
 * both a fresh sign-in and a cold load.
 */
function withAccountLocale(user: User): User {
  adoptAccountLocale(user?.locale);
  return user;
}

/**
 * Fetches the current authenticated user.
 * Throws an error if the request fails.
 */
export async function fetchMe(): Promise<User> {
  const res = await reachBackend(() =>
    fetchWithAuth(`${import.meta.env.VITE_BACKEND_API_URL}/auth/me`, {
      method: "GET",
      credentials: "include",
    }),
  );

  if (!res.ok) {
    throw new Error("Failed to fetch user");
  }

  return withAccountLocale(await res.json());
}

/**
 * Fetches the current authenticated user if present.
 * Returns null when there is no valid session.
 */
export async function fetchMeOptional(): Promise<User | null> {
  const requestMe = () =>
    reachBackend(() =>
      fetch(`${import.meta.env.VITE_BACKEND_API_URL}/auth/me`, {
        method: "GET",
        credentials: "include",
      }),
    );

  let res = await requestMe();

  if (res.status === 401) {
    const refreshed = await refreshSession();
    if (!refreshed) {
      return null;
    }

    res = await requestMe();
    if (res.status === 401) {
      return null;
    }
  }

  if (!res.ok) {
    throw new Error("Failed to fetch user");
  }

  return withAccountLocale(await res.json());
}

/** Which ways this deployment can sign somebody in. */
export type AuthProviders = {
  github: boolean;
  google: boolean;
  /** Sign in with Apple (`APPLE_SIGNIN_*` on the backend). */
  apple: boolean;
  /** Reviewer email + password accounts (`REVIEW_LOGIN_ACCOUNTS`). */
  review: boolean;
  /** Accounts with their own password (`LOCAL_LOGIN_ENABLED`). */
  local: boolean;
  /** The server's OpenID Connect provider (`OIDC_*`), or null. */
  oidc: { name: string } | null;
};

/**
 * Asks the backend which sign-in buttons to offer.
 *
 * Every provider is optional and configured per deployment, so a
 * build-time `VITE_` flag could not answer this — a self-hosted image is
 * built once and configured per install. Unauthenticated, like the login
 * page itself.
 *
 * Never throws: a login page that cannot reach this should still offer
 * GitHub rather than render an error, so a failed call degrades to "GitHub
 * only" — which is what every deployment has today.
 */
export async function fetchAuthProviders(): Promise<AuthProviders> {
  const fallback: AuthProviders = {
    github: true,
    google: false,
    apple: false,
    review: false,
    local: false,
    oidc: null,
  };
  try {
    const res = await fetch(
      `${import.meta.env.VITE_BACKEND_API_URL}/auth/providers`
    );
    if (!res.ok) {
      return fallback;
    }
    const body = (await res.json()) as Partial<AuthProviders>;
    return {
      github: body.github !== false,
      google: body.google === true,
      apple: body.apple === true,
      review: body.review === true,
      local: body.local === true,
      oidc:
        typeof body.oidc?.name === "string" ? { name: body.oidc.name } : null,
    };
  } catch {
    return fallback;
  }
}

/**
 * Refreshes an expired access token without signing out or redirecting on
 * failure, for best-effort calls that must not end the session themselves.
 * Shares the single in-flight refresh with every other caller.
 */
export function refreshAuthSession(): Promise<boolean> {
  return refreshSession();
}

/**
 * Performs an authenticated fetch and redirects to login on 401 responses.
 */
export async function fetchWithAuth(
  input: RequestInfo,
  init?: RequestInit,
  skipRefresh = false
) {
  const response = await fetch(input, {
    ...init,
    credentials: "include",
  });

  if (response.status === 401 && !skipRefresh) {
    const refreshed = await refreshSession();
    if (refreshed) {
      return fetchWithAuth(input, init, true);
    }
  }

  if (response.status === 401) {
    await logout({
      redirect: false,
      showSuccessToast: false,
      suppressFailure: true,
    });
    redirectTo(expiredLoginPath());
    throw new AuthExpiredError();
  }

  return response;
}

/**
 * Fetches a short-lived Yorkie auth-webhook token for the current session,
 * for the Yorkie client's `authTokenInjector`. Routes through `fetchWithAuth`
 * so an expired session refreshes (or redirects to login) transparently.
 */
export async function fetchYorkieToken(): Promise<string> {
  const res = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/auth/yorkie-token`,
    { method: "GET", credentials: "include" }
  );
  if (!res.ok) {
    throw new Error("Failed to fetch Yorkie token");
  }
  const { token } = (await res.json()) as { token: string };
  return token;
}

/**
 * Fetches a Yorkie auth-webhook token for an anonymous share-link visitor.
 * The webhook validates the wrapped share token (existence, expiry, role).
 */
export async function fetchYorkieShareToken(
  shareToken: string
): Promise<string> {
  // POST with the token in the body (not the URL) so this access-granting
  // token stays out of request URLs and server access logs.
  const res = await fetch(
    `${import.meta.env.VITE_BACKEND_API_URL}/auth/yorkie-token/share`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: shareToken }),
    }
  );
  if (!res.ok) {
    throw new Error("Failed to fetch Yorkie share token");
  }
  const { token } = (await res.json()) as { token: string };
  return token;
}
