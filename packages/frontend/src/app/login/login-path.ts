/**
 * The sign-in URL for a signed-out visitor who opened `location`, carrying it
 * as `?returnTo=` so signing in lands them where they were going: an invite
 * link (`/invite/:token`, whose token is the whole point of the visit), a
 * shared document, a chat thread.
 *
 * The login page forwards `returnTo` to the backend, whose `safeReturnPath`
 * (packages/backend/src/auth/login-return-path.ts) accepts any root-relative
 * path with its query and fragment, and refuses anything that could leave
 * the site. A router `location` is always root-relative and basename-free,
 * which is the shape both it and `signedInTarget` expect.
 */
export function loginPathFor(location: {
  pathname: string;
  search?: string;
  hash?: string;
}): string {
  const target = `${location.pathname}${location.search ?? ""}${location.hash ?? ""}`;
  // `/` would only send them back to the root they get anyway.
  if (target === "/" || target === "") return "/login";
  return `/login?returnTo=${encodeURIComponent(target)}`;
}

/** Whether a `returnTo` is a workspace invite, which the login page names. */
export function isInviteReturn(returnTo: string | null | undefined): boolean {
  return !!returnTo && returnTo.startsWith("/invite/");
}
