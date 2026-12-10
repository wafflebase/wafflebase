/**
 * Which OAuth providers this deployment can actually sign somebody in with.
 *
 * GitHub is not optional — it is the login every install is configured for,
 * and the CLI flow is built on it. Google is, and it has to be: adding a
 * second strategy unconditionally would mean `passport-google-oauth20`
 * throwing `OAuth2Strategy requires a clientID option` at boot on every
 * existing deployment, which turns a new feature into an outage for
 * everyone who does not want it.
 *
 * Read off `process.env` rather than `ConfigService` for the same reason
 * `oauth-state.ts` and `github-auth.guard.ts` do: the answer is needed
 * while the module's provider list is being built, before any injector
 * exists.
 */

/** The three variables a working Google login needs. */
const GOOGLE_VARS = [
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_CALLBACK_URL',
] as const;

function googleVarsSet(): number {
  return GOOGLE_VARS.filter((name) => (process.env[name] ?? '').trim() !== '')
    .length;
}

/**
 * Whether `GET /auth/google` is served.
 *
 * `GOOGLE_CALLBACK_URL` counts, unlike GitHub's, where an unset callback URL
 * is a working install: GitHub falls back to the URL registered on the OAuth
 * app, and Google does not — its authorization endpoint requires an explicit
 * `redirect_uri` and answers `redirect_uri_mismatch` without one. A login
 * that can only fail at Google is worse than a button that is not there.
 */
export function googleAuthConfigured(): boolean {
  return googleVarsSet() === GOOGLE_VARS.length;
}

/**
 * Some but not all of them — a typo, or a half-finished setup. Worth one
 * warning at boot, because the symptom is otherwise a button that silently
 * never appears.
 */
export function googleAuthPartiallyConfigured(): boolean {
  const set = googleVarsSet();
  return set > 0 && set < GOOGLE_VARS.length;
}

/** The names of the variables that are still missing, for that warning. */
export function missingGoogleAuthVars(): string[] {
  return GOOGLE_VARS.filter((name) => (process.env[name] ?? '').trim() === '');
}

/**
 * The five variables a working Sign in with Apple needs: the Services ID the
 * web flow authorizes as (`APPLE_SIGNIN_CLIENT_ID`), the team and key that
 * sign its ES256 client secret, the `.p8` key itself (PEM text; `\n`
 * escapes are accepted so it fits on one line of an `.env`), and the
 * redirect URL registered on the Services ID.
 *
 * Optional for the same reason Google is: an install without an Apple
 * Developer account must keep booting with its login page as it was.
 */
const APPLE_VARS = [
  'APPLE_SIGNIN_CLIENT_ID',
  'APPLE_SIGNIN_TEAM_ID',
  'APPLE_SIGNIN_KEY_ID',
  'APPLE_SIGNIN_PRIVATE_KEY',
  'APPLE_SIGNIN_CALLBACK_URL',
] as const;

function appleVarsSet(): number {
  return APPLE_VARS.filter((name) => (process.env[name] ?? '').trim() !== '')
    .length;
}

/**
 * Whether the callback URL is one Apple will redirect to and one the Apple
 * state cookie can be read on. Apple accepts only https return URLs, and the
 * flow's cookie is `SameSite=None`, which a browser accepts only with
 * `Secure` (`apple-signin.ts`), so an http callback is a login that could
 * never come back.
 */
function appleCallbackIsHttps(): boolean {
  const raw = (process.env.APPLE_SIGNIN_CALLBACK_URL ?? '').trim();
  try {
    return new URL(raw).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Whether `GET /auth/apple` (and its callback) is served. */
export function appleAuthConfigured(): boolean {
  return appleVarsSet() === APPLE_VARS.length && appleCallbackIsHttps();
}

/**
 * Some but not all of them, or all of them with a callback URL that is not
 * https. Worth one warning at boot, like Google's.
 */
export function appleAuthMisconfigured(): boolean {
  return appleVarsSet() > 0 && !appleAuthConfigured();
}

/** What is wrong, for that warning. */
export function appleAuthProblems(): string[] {
  const problems = APPLE_VARS.filter(
    (name) => (process.env[name] ?? '').trim() === '',
  ).map((name) => `${name} is not set`);
  if (
    (process.env.APPLE_SIGNIN_CALLBACK_URL ?? '').trim() !== '' &&
    !appleCallbackIsHttps()
  ) {
    problems.push('APPLE_SIGNIN_CALLBACK_URL is not an https URL');
  }
  return problems;
}
