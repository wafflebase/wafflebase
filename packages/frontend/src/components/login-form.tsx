import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { isAppShell } from '@/lib/desktop-shell';
import { WbButton } from '@/app/home/primitives/wb-button';
import { Input } from '@/components/ui/input';
import { isInviteReturn } from '@/app/login/login-path';

/**
 * What `?error=` on the login page means.
 *
 * `GET /auth/github/callback` refuses a callback whose OAuth state does not
 * match the cookie that started the login, and returns the browser here with
 * `?error=` rather than a JSON 401 it cannot act on. That is reachable with no
 * attacker at all — the state cookie expires, and opening a second login tab
 * can replace the first tab's — so the page has to explain it and offer the
 * retry rather than leave the button looking untouched.
 *
 * A `Map` rather than an object literal because the key is a query parameter,
 * so the lookup is over a string the URL chose. An object literal answers for
 * its prototype too: `?error=toString` returns an inherited function, which
 * React renders as nothing, and `?error=__proto__` returns an object, which
 * React refuses to render at all — so the banner explaining one failed
 * sign-in would become a second one.
 *
 * `login_state` is carried alongside `oauth_state` because the two names for
 * the same refusal have both been in the callback's vocabulary; a build that
 * only knew one would answer the other with the generic message.
 */
const LOGIN_ERRORS = new Map<string, string>([
  [
    'oauth_state',
    'That sign-in link expired or was started in another tab. Sign in again.',
  ],
  [
    'login_state',
    'That sign-in link expired or was started in another tab. Sign in again.',
  ],
  // The provider handed back a profile the callback cannot sign in with. It
  // is reported here rather than as a backend 401 for the same reason as the
  // state refusals: the person has something to do about it, and can only do
  // it from a page they can read.
  [
    'unverified_email',
    'That account has no verified email address. Verify your address with the provider, then sign in again.',
  ],
  [
    'no_email',
    'That account did not share an email address, which Wafflebase signs you in by. Try the other provider.',
  ],
  [
    'email_conflict',
    'An account already exists for that email address under the other sign-in provider. Sign in with that provider once, and this one will work too.',
  ],
  // The account is a workspace bot's: it works only through the API keys a
  // host is paired with, never through a sign-in.
  [
    'bot_account',
    'That account belongs to a workspace bot, which cannot sign in. Sign in with your own account.',
  ],
  // The desktop app's handoff could not redeem its one-time code: it expired,
  // was already used, or came from another sign-in.
  [
    'desktop_session',
    'The desktop app could not finish signing you in. Sign in again.',
  ],
  // The person cancelled at the provider (Sign in with Apple's Cancel).
  ['oauth_denied', 'Sign-in was cancelled. Sign in again when you are ready.'],
  // Apple's answer could not be verified or redeemed; nothing was signed in.
  ['apple_failed', 'Apple could not confirm that sign-in. Sign in again.'],
  // The reviewer email + password form. One message for every cause — a
  // wrong password, an unknown address, an address that is a real account —
  // so the page tells nobody which addresses exist.
  [
    'review_login_failed',
    'That review account email or password is incorrect.',
  ],
]);

/** "GitHub", "Apple or GitHub", "Google, Apple or GitHub". */
function providerList(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;
}

/** Shown for a code this build does not recognise, so none is silent. */
const GENERIC_LOGIN_ERROR =
  'That sign-in could not be completed. Sign in again.';

/**
 * Renders the LoginForm component.
 */
export function LoginForm({
  className,
  error,
  returnTo,
  googleEnabled = false,
  appleEnabled = false,
  reviewEnabled = false,
  reviewOpen = false,
  ...props
}: React.ComponentPropsWithoutRef<'div'> & {
  error?: string | null;
  /**
   * Whether this deployment has reviewer accounts (`review` from
   * `GET /auth/providers`, set by `REVIEW_LOGIN_ACCOUNTS`). Off by default
   * and on almost nowhere: it exists for a connector directory's test
   * users, who cannot pass an OAuth provider's new-device challenge.
   */
  reviewEnabled?: boolean;
  /**
   * Show the reviewer form already expanded (`?review=1`, which a failed
   * reviewer sign-in comes back with).
   */
  reviewOpen?: boolean;
  /**
   * Whether this deployment offers Sign in with Apple, per
   * `GET /auth/providers`. Defaults to false for the same reason as Google.
   * In the desktop and iOS apps the shell takes this link over like the
   * GitHub one and runs it through the system browser.
   */
  appleEnabled?: boolean;
  /**
   * Whether this deployment has a Google OAuth client configured, per
   * `GET /auth/providers`. Defaults to false: Google is optional, and a
   * button that leads to a 404 is worse than no button.
   */
  googleEnabled?: boolean;
  /**
   * Where to send the browser after a successful login. Forwarded to
   * `GET /auth/github?returnTo=`, which stores it in its own short-lived
   * cookie and re-validates it in the OAuth callback — it is a *request*, not
   * a promise, and the server refuses anything that is not a same-origin path
   * (`packages/backend/src/auth/login-return-path.ts`).
   */
  returnTo?: string | null;
}) {
  // `error` is raw query-string input, so the lookup must not walk the
  // prototype chain — see `LOGIN_ERRORS`.
  const message = error
    ? (LOGIN_ERRORS.get(error) ?? GENERIC_LOGIN_ERROR)
    : null;

  // Every button carries the same `?returnTo=`: it is the backend that stores
  // and re-validates it, so no provider needs its own handling.
  const query = returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : '';
  const startUrl = (provider: string) =>
    `${import.meta.env.VITE_BACKEND_API_URL}/auth/${provider}${query}`;

  // The desktop and iOS shells take over only the GitHub and Apple links
  // (`/auth/providers` reports no `desktop.google` or `mobile.google`): a
  // Google link there would sign in the system browser, not the app.
  const showGoogle = googleEnabled && !isAppShell();
  // Most-held account first: Google, then Apple, then GitHub. All three
  // share one style, so no provider is pushed over the others; Apple's
  // guidelines ask that its button be as prominent as any other.
  // A lone GitHub button (the self-hosted default) is the page's one
  // action, so it keeps the primary fill.
  const onlyGitHub = !showGoogle && !appleEnabled;
  const providers = providerList([
    ...(showGoogle ? ['Google'] : []),
    ...(appleEnabled ? ['Apple'] : []),
    'GitHub',
  ]);
  // Someone who opened an invite link and was sent here to sign in should
  // see that they are on their way into a workspace, not being offered a
  // new one of their own.
  const invited = isInviteReturn(returnTo);
  const [reviewShown, setReviewShown] = useState(reviewOpen);

  // A `div`, not a `form`: the provider buttons are plain links, and the
  // reviewer form below is a real `<form>`, which may not nest in another.
  return (
    <div className={cn('flex flex-col gap-7', className)} {...props}>
      <div className="flex flex-col items-center gap-2 text-center">
        <h1
          className="font-display font-semibold text-[28px] tracking-[-0.02em] text-[color:var(--wb-ink)] m-0"
          style={{ fontFeatureSettings: "'ss01' on, 'ss02' on" }}
        >
          {invited ? "You've been invited" : 'Sign in to Wafflebase'}
        </h1>
        <p className="text-balance text-[14.5px] leading-[1.55] text-[color:var(--wb-sub)] m-0">
          {invited
            ? `Sign in with your ${providers} account to join the workspace.`
            : `Use your ${providers} account. Signing in for the first time creates your workspace.`}
        </p>
      </div>
      {message && (
        <p
          role="alert"
          // Berry is the brand layer's error hue (DESIGN.md), but at 3.7:1
          // on paper it is a border and a tint, never the words: the text
          // stays ink. `rounded-xl` keeps it in the card's rounder family.
          className="text-balance text-center text-[13.5px] leading-[1.5] text-[color:var(--wb-ink)] rounded-xl border border-[color:var(--wb-berry)]/50 bg-[color:color-mix(in_srgb,var(--wb-berry)_8%,var(--wb-paper))] px-4 py-3 m-0"
        >
          {message}
        </p>
      )}
      <div className="flex flex-col gap-3">
        {showGoogle && (
          <WbButton asChild variant="ghost" size="lg" className="w-full">
            <Link to={startUrl('google')} rel="noopener noreferrer">
              {/* Google's four-colour mark. Fixed brand colours rather than
                  `currentColor`: the guidelines require the logo be shown in
                  its own colours, and it reads on both themes. */}
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                className="size-4"
                aria-hidden="true"
              >
                <path
                  d="M23.52 12.273c0-.851-.076-1.67-.218-2.455H12v4.642h6.458a5.52 5.52 0 0 1-2.394 3.622v3.01h3.878c2.269-2.089 3.578-5.165 3.578-8.819"
                  fill="#4285F4"
                />
                <path
                  d="M12 24c3.24 0 5.956-1.075 7.942-2.908l-3.878-3.01c-1.075.72-2.45 1.145-4.064 1.145-3.125 0-5.77-2.11-6.715-4.946H1.276v3.107A11.995 11.995 0 0 0 12 24"
                  fill="#34A853"
                />
                <path
                  d="M5.285 14.281a7.212 7.212 0 0 1 0-4.562V6.612H1.276a12.005 12.005 0 0 0 0 10.776l4.009-3.107"
                  fill="#FBBC05"
                />
                <path
                  d="M12 4.773c1.763 0 3.345.606 4.59 1.795l3.44-3.44C17.951 1.19 15.235 0 12 0 7.31 0 3.251 2.69 1.276 6.612l4.009 3.107C6.23 6.883 8.875 4.773 12 4.773"
                  fill="#EA4335"
                />
              </svg>
              Continue with Google
            </Link>
          </WbButton>
        )}
        {appleEnabled && (
          <WbButton asChild variant="ghost" size="lg" className="w-full">
            <Link to={startUrl('apple')} rel="noopener noreferrer">
              {/* Apple's mark in the text colour: Apple's guidelines allow
                  the logo only in black or white, which `currentColor`
                  gives on either theme. */}
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                className="size-4"
                aria-hidden="true"
              >
                <path
                  d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z"
                  fill="currentColor"
                />
              </svg>
              Continue with Apple
            </Link>
          </WbButton>
        )}
        <WbButton
          asChild
          variant={onlyGitHub ? 'primary' : 'ghost'}
          size="lg"
          className="w-full"
        >
          <Link to={startUrl('github')} rel="noopener noreferrer">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              className="size-4"
              aria-hidden="true"
            >
              <path
                d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
                fill="currentColor"
              />
            </svg>
            Continue with GitHub
          </Link>
        </WbButton>
      </div>
      {reviewEnabled &&
        // The reviewer form is a native cross-origin POST, which an app
        // shell hands to the system browser and cancels; reviewers use
        // the web.
        !isAppShell() &&
        (reviewShown ? (
          <ReviewLoginForm returnTo={returnTo} />
        ) : (
          <button
            type="button"
            onClick={() => setReviewShown(true)}
            className="self-center -my-3 px-2 py-2 text-[13px] text-[color:var(--wb-sub)] underline-offset-4 hover:underline hover:text-[color:var(--wb-ink)] rounded-md cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--wb-syrup)]/40 transition-colors"
          >
            Sign in with a review account
          </button>
        ))}
    </div>
  );
}

/**
 * The reviewer email + password form (`POST /auth/review/login`), for the
 * temporary test accounts a connector directory's reviewers are given; the
 * backend expires them (at most 31 days) and their sessions with them.
 *
 * A native form post, not `fetch`: the backend answers with the session
 * cookies and a `303` to the frontend, exactly as an OAuth callback does,
 * so the browser navigates and no script handles a credential response. The
 * backend checks `Origin` against this site, and `returnTo` rides along the
 * same way the provider links carry it, re-validated there.
 */
function ReviewLoginForm({ returnTo }: { returnTo?: string | null }) {
  const id = useId();
  const labelClass = 'text-[13px] font-medium text-[color:var(--wb-ink)]';
  return (
    <form
      method="post"
      action={`${import.meta.env.VITE_BACKEND_API_URL}/auth/review/login`}
      aria-label="Sign in with a review account"
      className="flex flex-col gap-3 border-t border-[color:var(--wb-rule)] pt-6"
    >
      {returnTo && <input type="hidden" name="returnTo" value={returnTo} />}
      <p className="text-[12.5px] leading-[1.5] text-[color:var(--wb-sub)] m-0">
        For app-directory reviewers. Accounts expire automatically.
      </p>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-email`} className={labelClass}>
          Review account email
        </label>
        <Input
          id={`${id}-email`}
          name="email"
          type="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-password`} className={labelClass}>
          Password
        </label>
        <Input
          id={`${id}-password`}
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </div>
      <WbButton type="submit" variant="ghost" size="lg" className="w-full mt-1">
        Sign in
      </WbButton>
    </form>
  );
}
