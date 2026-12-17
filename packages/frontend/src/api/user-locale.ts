import type { Locale } from "@wafflebase/core/i18n";

/**
 * Saves the UI language on the account (`PUT /users/me/locale`; null follows
 * the browser), so a new browser starts in it and pushes are written in it.
 *
 * Best-effort and never throws: the browser's own copy is what the page
 * renders from, so a signed-out visitor or a failed request only means the
 * account keeps its old value. Plain `fetch`, not `fetchWithAuth`, because a
 * 401 here must not sign anybody out or redirect them. `keepalive` lets the
 * request finish across the reload that follows a language change.
 */
export async function saveUserLocale(locale: Locale | null): Promise<boolean> {
  try {
    const res = await fetch(
      `${import.meta.env.VITE_BACKEND_API_URL}/users/me/locale`,
      {
        method: "PUT",
        credentials: "include",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale }),
      },
    );
    return res.ok;
  } catch {
    return false;
  }
}
