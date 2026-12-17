import type { Locale } from "@wafflebase/core/i18n";
import { refreshAuthSession } from "./auth";

/**
 * Saves the UI language on the account (`PUT /users/me/locale`; null follows
 * the browser), so a new browser starts in it and pushes are written in it.
 *
 * Best-effort and never throws: the browser's own copy is what the page
 * renders from, so a signed-out visitor or a failed request only means the
 * account keeps its old value. Plain `fetch`, not `fetchWithAuth`, because a
 * 401 here must not sign anybody out or redirect them; an expired access
 * token is refreshed once instead. `keepalive` lets the request finish if
 * the reload that follows a language change outruns it.
 */
export async function saveUserLocale(locale: Locale | null): Promise<boolean> {
  const put = () =>
    fetch(`${import.meta.env.VITE_BACKEND_API_URL}/users/me/locale`, {
      method: "PUT",
      credentials: "include",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locale }),
    });
  try {
    let res = await put();
    // An access token past its hour answers 401; refresh it once and retry,
    // without the sign-out that `fetchWithAuth` would do on failure.
    if (res.status === 401 && (await refreshAuthSession())) res = await put();
    return res.ok;
  } catch {
    return false;
  }
}
