import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

/**
 * The frontend half of the push hand-off: the iOS shell puts the APNs token
 * on `window.__WAFFLEBASE_APNS__` and dispatches `wafflebase:apns-token`; the
 * signed-in app registers it, and sign-out unregisters it.
 */
const TOKEN = 'ab'.repeat(32);
const BACKEND = import.meta.env.VITE_BACKEND_API_URL;

type FetchCall = { url: string; init: RequestInit };

describe('APNs token hand-off', () => {
  let calls: FetchCall[];
  let status: number;

  beforeEach(() => {
    vi.resetModules();
    calls = [];
    status = 204;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return new Response(null, { status });
      }),
    );
  });

  afterEach(() => {
    delete window.__WAFFLEBASE_APNS__;
    vi.unstubAllGlobals();
  });

  async function load() {
    return await import('../../src/lib/apns-token.ts');
  }

  function handOff(detail: unknown) {
    window.__WAFFLEBASE_APNS__ = detail;
    window.dispatchEvent(new CustomEvent('wafflebase:apns-token', { detail }));
  }

  /** Lets the fire-and-forget registration settle. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  function registrations() {
    return calls.filter((c) => c.init.method === 'POST');
  }

  test('registers a token the page already had at startup', async () => {
    window.__WAFFLEBASE_APNS__ = { token: TOKEN, environment: 'sandbox' };
    const { startPushRegistration } = await load();

    const stop = startPushRegistration();
    await settle();

    expect(registrations()).toHaveLength(1);
    const [{ url, init }] = registrations();
    expect(url).toBe(`${BACKEND}/push/devices`);
    expect(init.credentials).toBe('include');
    expect(JSON.parse(init.body as string)).toEqual({
      token: TOKEN,
      platform: 'ios',
      environment: 'sandbox',
    });
    stop();
  });

  test('registers a token handed over after startup, once per token', async () => {
    const { startPushRegistration } = await load();
    const stop = startPushRegistration();
    expect(calls).toHaveLength(0);

    handOff({ token: TOKEN, environment: 'production' });
    handOff({ token: TOKEN, environment: 'production' });
    await settle();
    expect(registrations()).toHaveLength(1);

    // A new token (a reinstall, a restore) registers again.
    handOff({ token: 'cd'.repeat(32), environment: 'production' });
    await settle();
    expect(registrations()).toHaveLength(2);

    stop();
    handOff({ token: 'ef'.repeat(32), environment: 'production' });
    await settle();
    expect(registrations()).toHaveLength(2);
  });

  test('retries a registration that failed on the next hand-off', async () => {
    const { startPushRegistration } = await load();
    const stop = startPushRegistration();

    status = 500;
    handOff({ token: TOKEN, environment: 'production' });
    await settle();
    status = 204;
    handOff({ token: TOKEN, environment: 'production' });
    await settle();

    expect(registrations()).toHaveLength(2);
    stop();
  });

  test.each([
    ['no token', { environment: 'production' }],
    ['a non-hex token', { token: 'zz'.repeat(32), environment: 'production' }],
    ['an unknown environment', { token: TOKEN, environment: 'staging' }],
    ['a string', TOKEN],
    ['null', null],
  ])('ignores %s', async (_label, detail) => {
    const { startPushRegistration } = await load();
    const stop = startPushRegistration();

    handOff(detail);
    await settle();

    expect(calls).toHaveLength(0);
    stop();
  });

  test('accepts an uppercase token as its lowercase form', async () => {
    const { parseApnsToken } = await load();
    expect(
      parseApnsToken({ token: TOKEN.toUpperCase(), environment: 'sandbox' }),
    ).toEqual({ token: TOKEN, environment: 'sandbox' });
  });

  test('sign-out unregisters the device before the session ends', async () => {
    window.__WAFFLEBASE_APNS__ = { token: TOKEN, environment: 'production' };
    // `logout` navigates; jsdom refuses that, so the setter is a no-op.
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { set href(_value: string) {}, get href() { return '/'; } },
    });
    const { logout } = await import('../../src/api/auth.ts');

    await logout({ showSuccessToast: false });

    expect(calls.map((c) => [c.init.method, c.url])).toEqual([
      ['DELETE', `${BACKEND}/push/devices/${TOKEN}`],
      ['POST', `${BACKEND}/auth/logout`],
    ]);
  });

  test('a hanging unregister does not block sign-out', async () => {
    window.__WAFFLEBASE_APNS__ = { token: TOKEN, environment: 'production' };
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { set href(_value: string) {}, get href() { return '/'; } },
    });
    // The DELETE is accepted and never answered, and ignores its abort
    // signal too: only the deadline can let sign-out go on.
    let unregisterSignal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit) => {
        calls.push({ url, init });
        if (init.method === 'DELETE') {
          unregisterSignal = init.signal ?? undefined;
          return new Promise<Response>(() => {});
        }
        return Promise.resolve(new Response(null, { status: 204 }));
      }),
    );
    vi.useFakeTimers();
    try {
      const { logout } = await import('../../src/api/auth.ts');
      const { UNREGISTER_TIMEOUT_MS } = await import(
        '../../src/api/push-devices.ts'
      );

      let finished = false;
      const signingOut = logout({ showSuccessToast: false }).then(() => {
        finished = true;
      });

      await vi.advanceTimersByTimeAsync(UNREGISTER_TIMEOUT_MS - 1);
      expect(finished).toBe(false);
      expect(calls.map((c) => c.init.method)).toEqual(['DELETE']);

      await vi.advanceTimersByTimeAsync(1);
      await signingOut;

      expect(finished).toBe(true);
      expect(unregisterSignal?.aborted).toBe(true);
      expect(calls.map((c) => [c.init.method, c.url])).toEqual([
        ['DELETE', `${BACKEND}/push/devices/${TOKEN}`],
        ['POST', `${BACKEND}/auth/logout`],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a hanging unregister does not block Change server', async () => {
    window.__WAFFLEBASE_APNS__ = { token: TOKEN, environment: 'production' };
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {})),
    );
    vi.useFakeTimers();
    try {
      const { unregisterCurrentPushDevice } = await load();
      const { UNREGISTER_TIMEOUT_MS } = await import(
        '../../src/api/push-devices.ts'
      );

      let settled = false;
      const leaving = unregisterCurrentPushDevice().then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(UNREGISTER_TIMEOUT_MS);
      await leaving;

      expect(settled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test('sign-out outside the iOS app sends no unregister', async () => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { set href(_value: string) {}, get href() { return '/'; } },
    });
    const { logout } = await import('../../src/api/auth.ts');

    await logout({ showSuccessToast: false });

    expect(calls.map((c) => c.init.method)).toEqual(['POST']);
  });
});
