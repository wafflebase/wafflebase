import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import { LoginForm } from '@/components/login-form';
import LoginPage from '@/app/login/page';

/**
 * The refusal half of the OAuth `state` check, and the only thing it leaves a
 * person to act on. `GET /auth/github/callback` returns the browser to
 * `/login?error=…` instead of throwing a 400, and that redirect is only useful
 * if the page actually says something — an untested message can silently
 * become the button looking untouched after a failed sign-in.
 */
function renderForm(error?: string | null, googleEnabled = false) {
  render(
    <MemoryRouter>
      <LoginForm error={error} googleEnabled={googleEnabled} />
    </MemoryRouter>,
  );
}

describe('LoginForm', () => {
  it('shows no alert when there is no error', () => {
    renderForm(null);
    expect(screen.queryByRole('alert')).toBeNull();
    // getByText throws on no match, so this is the same assertion strength
    // as toBeInTheDocument().
    expect(screen.getByText('Continue with GitHub')).toBeTruthy();
  });

  // Both spellings of the same refusal have been in the callback's
  // vocabulary, so both have to reach a real message rather than the
  // fallback.
  it.each(['oauth_state', 'login_state'])(
    'explains the %s refusal and keeps the retry available',
    (code) => {
      renderForm(code);
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toContain('expired');
      expect(alert.textContent).toContain('another tab');
      expect(alert.textContent).toContain('Sign in again');
      // The retry path has to survive the error, or the message is advice
      // the page cannot take.
      expect(
        screen.getByRole('link', { name: /continue with github/i }),
      ).toBeTruthy();
    },
  );

  // A workspace bot's account is never signed in to; the callback refuses it
  // with `bot_account`, which has to read as that rather than the fallback.
  it('explains the bot_account refusal', () => {
    renderForm('bot_account');
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('bot');
    expect(alert.textContent).not.toContain('could not be completed');
  });

  /**
   * Google OAuth is optional and configured per deployment, so the button
   * follows `GET /auth/providers`. A button that is always there would lead
   * every self-hosted install to a 404, and one that is never there would
   * hide the feature on the installs that configured it.
   */
  it('offers no Google button by default', () => {
    renderForm(null);
    expect(
      screen.queryByRole('link', { name: /continue with google/i }),
    ).toBeNull();
  });

  it('offers Google alongside GitHub when the deployment has it', () => {
    renderForm(null, true);
    const google = screen.getByRole('link', { name: /continue with google/i });
    expect(google.getAttribute('href')).toContain('/auth/google');
    expect(
      screen.getByRole('link', { name: /continue with github/i }),
    ).toBeTruthy();
  });

  it('names the deployment’s own provider, as the one primary action', () => {
    render(
      <MemoryRouter>
        <LoginForm githubEnabled={false} oidcName="Acme ID" returnTo="/t/abc" />
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: 'Continue with Acme ID' });
    expect(link.getAttribute('href')).toContain(
      '/auth/oidc?returnTo=%2Ft%2Fabc',
    );
    expect(screen.queryByText('Continue with GitHub')).toBeNull();
  });

  it.each([
    ['signup_restricted', 'invite link'],
    ['account_suspended', 'suspended'],
    ['oidc_failed', 'verified'],
    ['oidc_unavailable', 'reached'],
    ['oidc_identity_conflict', 'different identity'],
  ])('explains the %s refusal', (code, words) => {
    renderForm(code);
    expect(screen.getByRole('alert').textContent).toContain(words);
  });

  // `returnTo` is what carries a template link through the sign-in; it has
  // to survive whichever provider the visitor picks.
  it('forwards returnTo on every provider', () => {
    render(
      <MemoryRouter>
        <LoginForm returnTo="/t/abc" googleEnabled appleEnabled />
      </MemoryRouter>,
    );
    for (const name of [
      /continue with github/i,
      /continue with google/i,
      /continue with apple/i,
    ]) {
      expect(screen.getByRole('link', { name }).getAttribute('href')).toContain(
        'returnTo=%2Ft%2Fabc',
      );
    }
  });

  /**
   * Sign in with Apple is optional like Google (App Store Guideline 4.8
   * wants it beside GitHub wherever the deployment has it). Its link is
   * `/auth/apple`, which the desktop and iOS shells intercept.
   */
  it('offers no Apple button by default', () => {
    renderForm(null, true);
    expect(
      screen.queryByRole('link', { name: /continue with apple/i }),
    ).toBeNull();
  });

  it('offers Apple when the deployment has it', () => {
    render(
      <MemoryRouter>
        <LoginForm appleEnabled />
      </MemoryRouter>,
    );
    const apple = screen.getByRole('link', { name: /continue with apple/i });
    expect(apple.getAttribute('href')).toMatch(/\/auth\/apple$/);
    expect(screen.getByText(/Use your Apple or GitHub account/)).toBeTruthy();
    expect(
      screen.queryByRole('link', { name: /continue with google/i }),
    ).toBeNull();
  });

  // Most-held account first, every button the same weight: none of them
  // is the filled primary that would push one provider over the others.
  it('orders the buttons Google, Apple, GitHub at equal weight', () => {
    render(
      <MemoryRouter>
        <LoginForm googleEnabled appleEnabled />
      </MemoryRouter>,
    );
    const links = screen.getAllByRole('link', { name: /continue with/i });
    expect(links.map((link) => link.textContent?.trim())).toEqual([
      'Continue with Google',
      'Continue with Apple',
      'Continue with GitHub',
    ]);
    const classes = new Set(links.map((link) => link.className));
    expect(classes.size).toBe(1);
    expect(links[0].className).not.toContain('bg-primary');
  });

  // Without Google or Apple the GitHub button is the page's only action, so
  // it stays the filled primary rather than reading as a secondary choice.
  it('keeps a lone GitHub button primary', () => {
    renderForm(null);
    expect(
      screen.getByRole('link', { name: /continue with github/i }).className,
    ).toContain('bg-primary');
  });

  /**
   * The desktop and iOS shells take over only the GitHub and Apple links;
   * Google has no native mode there, so its link would sign in the system
   * browser and leave the app signed out.
   */
  it.each(['ios', 'macos'])(
    'leaves Google out inside the %s shell',
    (platform) => {
      vi.stubGlobal('__WAFFLEBASE_DESKTOP__', { platform });
      try {
        render(
          <MemoryRouter>
            <LoginForm googleEnabled appleEnabled />
          </MemoryRouter>,
        );
        expect(
          screen.queryByRole('link', { name: /continue with google/i }),
        ).toBeNull();
        expect(
          screen.getByText(/Use your Apple or GitHub account/),
        ).toBeTruthy();
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it('names every offered provider', () => {
    render(
      <MemoryRouter>
        <LoginForm googleEnabled appleEnabled />
      </MemoryRouter>,
    );
    expect(
      screen.getByText(/Use your Google, Apple or GitHub account/),
    ).toBeTruthy();
  });

  it.each(['oauth_denied', 'apple_failed'])(
    'explains the %s refusal',
    (code) => {
      renderForm(code);
      expect(screen.getByRole('alert').textContent).not.toContain(
        'could not be completed',
      );
    },
  );

  it('falls back to a generic message for an unknown code', () => {
    renderForm('something_new');
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('could not be completed');
    // Never echo the raw code back into the page.
    expect(alert.textContent).not.toContain('something_new');
  });

  // `error` is whatever the URL says, so a lookup that walks the prototype
  // chain has answers for codes nobody defined: `toString` and friends give a
  // function, which React renders as nothing, and `__proto__` gives an object,
  // which React refuses to render at all — taking the login page down with it.
  // Enumerated rather than sampled, because the two failure modes differ.
  it.each([
    'toString',
    'constructor',
    'valueOf',
    'hasOwnProperty',
    '__proto__',
  ])('does not read the message for %s off the prototype chain', (name) => {
    renderForm(name);
    expect(screen.getByRole('alert').textContent).toContain(
      'could not be completed',
    );
    expect(
      screen.getByRole('link', { name: /continue with github/i }),
    ).toBeTruthy();
  });
});

describe('local accounts', () => {
  function renderLocal(props: Partial<Parameters<typeof LoginForm>[0]> = {}) {
    render(
      <MemoryRouter>
        <LoginForm localEnabled githubEnabled={false} {...props} />
      </MemoryRouter>,
    );
  }
  const form = (name: string) => screen.getByRole('form', { name });
  const hidden = (name: string, field: string) =>
    form(name).querySelector<HTMLInputElement>(`input[name="${field}"]`)?.value;

  it('is the whole page on an install with no OAuth app', () => {
    renderLocal({ returnTo: '/w/x' });
    expect(form('Sign in').getAttribute('action')).toContain(
      '/auth/local/login',
    );
    expect(form('Sign in').getAttribute('method')).toBe('post');
    expect(hidden('Sign in', 'returnTo')).toBe('/w/x');
    expect(screen.queryByRole('link')).toBeNull();
    // No registration without an invite.
    expect(screen.queryByText('I need an account')).toBeNull();
  });

  it('sits beside the providers a deployment has', () => {
    renderLocal({ githubEnabled: true });
    expect(form('Sign in')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /continue with github/i }),
    ).toBeTruthy();
  });

  it('offers an account to somebody holding an invite', () => {
    renderLocal({ returnTo: '/invite/tok-1' });
    expect(form('Create account').getAttribute('action')).toContain(
      '/auth/local/signup',
    );
    expect(hidden('Create account', 'inviteToken')).toBe('tok-1');

    fireEvent.click(screen.getByText('I already have an account'));
    expect(hidden('Sign in', 'returnTo')).toBe('/invite/tok-1');
  });

  it.each(['local_login_failed', 'local_email_taken'])(
    'opens an invite on signing in after %s',
    (error) => {
      renderLocal({ returnTo: '/invite/tok-1', error });
      expect(form('Sign in')).toBeTruthy();
      expect(screen.getByRole('alert')).toBeTruthy();
    },
  );
});

describe('LoginPage', () => {
  // The page asks the backend which providers exist. Stubbed so the test
  // does not depend on a network call — `fetchAuthProviders` swallows a
  // failure into "GitHub only", which would hide a regression here.
  function stubProviders(body: unknown, ok = true) {
    const fetchMock = vi.fn().mockResolvedValue({ ok, json: async () => body });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  function renderPage(entry = '/login') {
    render(
      <MemoryRouter initialEntries={[entry]}>
        <LoginPage />
      </MemoryRouter>,
    );
  }

  beforeEach(() => {
    stubProviders({ github: true, google: false });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /**
   * The wiring itself: the page has to ASK, and it has to hand the answer to
   * the form. Asserted with `google: true`, because the deployment default
   * and the component's initial state are both `false` — against a `false`
   * stub, deleting the effect, reading the wrong field, or never passing
   * `googleEnabled` down all still pass.
   */
  it('offers Google once the backend says the deployment has it', async () => {
    const fetchMock = stubProviders({ github: true, google: true });
    renderPage();

    const google = await screen.findByRole('link', {
      name: /continue with google/i,
    });
    expect(google.getAttribute('href')).toContain('/auth/google');
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/auth/providers'),
    );
  });

  it('swaps GitHub for the password form when that is all there is', async () => {
    stubProviders({ github: false, local: true });
    renderPage();

    await screen.findByRole('form', { name: 'Sign in' });
    expect(
      screen.queryByRole('link', { name: /continue with github/i }),
    ).toBeNull();
  });

  it('offers Apple once the backend says the deployment has it', async () => {
    stubProviders({ github: true, google: false, apple: true });
    renderPage();

    const apple = await screen.findByRole('link', {
      name: /continue with apple/i,
    });
    expect(apple.getAttribute('href')).toContain('/auth/apple');
  });

  it('keeps Apple off when the backend does not report it', async () => {
    const fetchMock = stubProviders({ github: true, google: true });
    renderPage();

    await screen.findByRole('link', { name: /continue with google/i });
    expect(fetchMock).toHaveBeenCalled();
    expect(
      screen.queryByRole('link', { name: /continue with apple/i }),
    ).toBeNull();
  });

  it('keeps Google off when the backend says it is not configured', async () => {
    const fetchMock = stubProviders({ github: true, google: false });
    renderPage();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(
      screen.queryByRole('link', { name: /continue with google/i }),
    ).toBeNull();
    expect(
      screen.getByRole('link', { name: /continue with github/i }),
    ).toBeTruthy();
  });

  // A login page whose backend is unreachable still has to offer the login
  // every deployment has, rather than rendering an error or a dead button.
  it('degrades to GitHub only when the request fails', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(
      screen.getByRole('link', { name: /continue with github/i }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('link', { name: /continue with google/i }),
    ).toBeNull();
  });

  it('wires ?error= from the URL into the form', () => {
    render(
      <MemoryRouter initialEntries={['/login?error=oauth_state']}>
        <LoginPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('alert').textContent).toContain('expired');
  });

  // The docs are a separate site (VitePress under /docs), not a route of this
  // app. A client-side <Link> rendered nothing at /docs — a blank page on the
  // web, and one the desktop shell never saw, so it could not send it to the
  // system browser. It has to be a real page navigation.
  it('links Docs as a page navigation, not an app route', () => {
    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="*" element={<p>unmatched route</p>} />
        </Routes>
      </MemoryRouter>,
    );
    const docs = screen.getByRole('link', { name: 'Docs' });
    // Absolute: a self-hosted server does not serve /docs (site-pages.ts).
    expect(docs.getAttribute('href')).toBe('https://wafflebase.io/docs/');
    fireEvent.click(docs);
    expect(screen.queryByText('unmatched route')).toBeNull();
  });

  it('renders no alert on a plain visit', () => {
    render(
      <MemoryRouter initialEntries={['/login']}>
        <LoginPage />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('LoginForm for an invite link', () => {
  // `PrivateRoute` sends a signed-out invitee here with the invite as
  // `returnTo`; the page should say where signing in takes them, and the
  // invite must ride along on the provider link.
  it('names the invitation and carries it to the provider', () => {
    render(
      <MemoryRouter>
        <LoginForm returnTo="/invite/tok123" />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('heading', { name: "You've been invited" }),
    ).toBeTruthy();
    expect(screen.getByText(/join the workspace/)).toBeTruthy();
    expect(
      screen
        .getByRole('link', { name: /continue with github/i })
        .getAttribute('href'),
    ).toContain(`returnTo=${encodeURIComponent('/invite/tok123')}`);
  });

  it('keeps the ordinary heading for any other returnTo', () => {
    render(
      <MemoryRouter>
        <LoginForm returnTo="/t/abc" />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('heading', { name: 'Sign in to Wafflebase' }),
    ).toBeTruthy();
  });
});

describe('LoginForm reviewer sign-in', () => {
  // Off almost everywhere: only a deployment that set
  // REVIEW_LOGIN_ACCOUNTS reports `review: true`.
  it('offers no review link unless the deployment has review accounts', () => {
    render(
      <MemoryRouter>
        <LoginForm />
      </MemoryRouter>,
    );
    expect(
      screen.queryByRole('button', { name: /sign in with a review account/i }),
    ).toBeNull();
    expect(screen.queryByLabelText(/password/i)).toBeNull();
  });

  it('reveals the form behind a secondary link', () => {
    render(
      <MemoryRouter>
        <LoginForm reviewEnabled />
      </MemoryRouter>,
    );
    expect(screen.queryByLabelText(/password/i)).toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: /sign in with a review account/i }),
    );
    expect(screen.getByLabelText(/review account email/i)).toBeTruthy();
    expect(screen.getByLabelText(/password/i)).toBeTruthy();
    // Says plainly these are temporary reviewer accounts, not a sign-up.
    expect(screen.getByText(/accounts expire automatically/i)).toBeTruthy();
  });

  // A native form post, so the backend's 303 + cookies are a navigation
  // like any OAuth callback, carrying the same returnTo the buttons use.
  it('posts natively to the backend with the return path', () => {
    render(
      <MemoryRouter>
        <LoginForm
          reviewEnabled
          reviewOpen
          returnTo="/oauth/consent?request=abc"
        />
      </MemoryRouter>,
    );
    const form = screen.getByRole('form', {
      name: /sign in with a review account/i,
    }) as HTMLFormElement;
    expect(form.getAttribute('method')).toBe('post');
    expect(form.getAttribute('action')).toMatch(/\/auth\/review\/login$/);
    const data = new FormData(form);
    expect(data.get('returnTo')).toBe('/oauth/consent?request=abc');
    expect(
      (screen.getByLabelText(/review account email/i) as HTMLInputElement).name,
    ).toBe('email');
    expect((screen.getByLabelText(/password/i) as HTMLInputElement).name).toBe(
      'password',
    );
  });

  it('sends no returnTo field when there is no return path', () => {
    render(
      <MemoryRouter>
        <LoginForm reviewEnabled reviewOpen />
      </MemoryRouter>,
    );
    const form = screen.getByRole('form', {
      name: /sign in with a review account/i,
    }) as HTMLFormElement;
    expect(new FormData(form).has('returnTo')).toBe(false);
  });

  it('explains a failed review sign-in', () => {
    render(
      <MemoryRouter>
        <LoginForm reviewEnabled reviewOpen error="review_login_failed" />
      </MemoryRouter>,
    );
    expect(screen.getByRole('alert').textContent).toBe(
      'That review account email or password is incorrect.',
    );
  });
});

describe('LoginPage reviewer sign-in', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // `?review=1` is what a failed attempt comes back with, so the form is
  // open again, holding the return path the backend preserved.
  it('opens the form for ?review=1 once the backend reports review', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ github: true, review: true }),
      }),
    );
    render(
      <MemoryRouter
        initialEntries={[
          '/login?error=review_login_failed&review=1&returnTo=%2Fw%2Fx',
        ]}
      >
        <LoginPage />
      </MemoryRouter>,
    );
    const form = (await screen.findByRole('form', {
      name: /sign in with a review account/i,
    })) as HTMLFormElement;
    expect(new FormData(form).get('returnTo')).toBe('/w/x');
    expect(screen.getByRole('alert').textContent).toContain('incorrect');
  });

  it('keeps the review link off when the backend does not report it', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ github: true, google: true }),
    });
    vi.stubGlobal('fetch', fetchMock);
    render(
      <MemoryRouter initialEntries={['/login?review=1']}>
        <LoginPage />
      </MemoryRouter>,
    );
    await screen.findByRole('link', { name: /continue with google/i });
    expect(screen.queryByRole('form')).toBeNull();
    expect(
      screen.queryByRole('button', { name: /sign in with a review account/i }),
    ).toBeNull();
  });

  it('hides the reviewer form inside an app shell', () => {
    const w = window as { __WAFFLEBASE_DESKTOP__?: unknown };
    w.__WAFFLEBASE_DESKTOP__ = { platform: 'ios' };
    try {
      render(
        <MemoryRouter>
          <LoginForm reviewEnabled reviewOpen />
        </MemoryRouter>,
      );
      expect(screen.queryByLabelText(/password/i)).toBeNull();
    } finally {
      delete w.__WAFFLEBASE_DESKTOP__;
    }
  });
});
