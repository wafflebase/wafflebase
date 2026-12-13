import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

/**
 * The frontend half of the share extension's sign-in: while signed in the
 * page exposes `window.__WAFFLEBASE_SHARE__.mintToken(deviceId)` for the iOS
 * shell, and sign-out revokes what it minted.
 */
const BACKEND = import.meta.env.VITE_BACKEND_API_URL;
const DEVICE = '8C1F5E2A-1B7D-4C3E-9F00-1234567890AB';
const KEY = 'wafflebase.shareDeviceId';
const USER = { name: 'Ada', email: 'ada@example.com' };

type FetchCall = { url: string; init: RequestInit };

describe('share extension bridge', () => {
  let calls: FetchCall[];
  let status: number;
  let body: unknown;

  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    calls = [];
    status = 201;
    body = { token: 'wfs_abc', expiresAt: '2027-01-10T00:00:00.000Z' };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        if (init.method === 'POST' && url.endsWith('/auth/share-tokens')) {
          return new Response(JSON.stringify(body), { status });
        }
        return new Response(null, { status: 204 });
      }),
    );
  });

  afterEach(() => {
    delete window.__WAFFLEBASE_SHARE__;
    localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function load() {
    return await import('../../src/api/share-tokens.ts');
  }

  function stubLocation() {
    // `logout` navigates; jsdom refuses that, so the setter is a no-op.
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        set href(_value: string) {},
        get href() {
          return 'http://localhost/';
        },
      },
    });
  }

  test('mints a token for the device and answers the contract shape', async () => {
    const { installShareBridge, backendBase } = await load();
    const remove = installShareBridge(() => USER);

    const grant = await window.__WAFFLEBASE_SHARE__!.mintToken(DEVICE);

    expect(grant).toEqual({
      token: 'wfs_abc',
      expiresAt: '2027-01-10T00:00:00.000Z',
      backend: backendBase(),
      user: USER,
    });
    expect(calls).toHaveLength(1);
    const [{ url, init }] = calls;
    expect(url).toBe(`${BACKEND}/auth/share-tokens`);
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(JSON.parse(init.body as string)).toEqual({ deviceId: DEVICE });
    expect(localStorage.getItem(KEY)).toBe(DEVICE);
    remove();
  });

  test('the backend is the absolute API base, without a trailing slash', async () => {
    const { backendBase } = await load();
    const api = new URL(BACKEND || '/', window.location.href);
    expect(backendBase()).toBe(`${api.origin}${api.pathname}`.replace(/\/+$/, ''));
    expect(backendBase()).not.toMatch(/\/$/);
  });

  test('the backend keeps a path prefix the API is served under', async () => {
    vi.stubEnv('VITE_BACKEND_API_URL', 'https://api.example.com/api/');
    try {
      const { backendBase } = await load();
      expect(backendBase()).toBe('https://api.example.com/api');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test('reads the user at mint time', async () => {
    const { installShareBridge } = await load();
    let user = USER;
    const remove = installShareBridge(() => user);
    user = { name: 'Grace', email: 'grace@example.com' };

    const grant = await window.__WAFFLEBASE_SHARE__!.mintToken(DEVICE);

    expect(grant?.user).toEqual({ name: 'Grace', email: 'grace@example.com' });
    remove();
  });

  test.each([
    ['a failed mint', () => (status = 401)],
    ['a malformed answer', () => (body = { token: 42 })],
  ])('answers null for %s and remembers nothing', async (_label, arrange) => {
    arrange();
    const { installShareBridge } = await load();
    const remove = installShareBridge(() => USER);

    expect(await window.__WAFFLEBASE_SHARE__!.mintToken(DEVICE)).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
    remove();
  });

  test.each([['an empty string', ''], ['a number', 7], ['undefined', undefined]])(
    'answers null for %s as the device id, without a request',
    async (_label, deviceId) => {
      const { installShareBridge } = await load();
      const remove = installShareBridge(() => USER);

      expect(await window.__WAFFLEBASE_SHARE__!.mintToken(deviceId)).toBeNull();
      expect(calls).toHaveLength(0);
      remove();
    },
  );

  test('still answers when storage is blocked', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { installShareBridge } = await load();
    const remove = installShareBridge(() => USER);

    expect(await window.__WAFFLEBASE_SHARE__!.mintToken(DEVICE)).not.toBeNull();
    remove();
  });

  test('the cleanup removes the global', async () => {
    const { installShareBridge } = await load();
    const remove = installShareBridge(() => USER);
    expect(window.__WAFFLEBASE_SHARE__).toBeDefined();
    remove();
    expect(window.__WAFFLEBASE_SHARE__).toBeUndefined();
  });

  test('a stale cleanup leaves a newer install alone', async () => {
    const { installShareBridge } = await load();
    const first = installShareBridge(() => USER);
    const second = installShareBridge(() => USER);
    const current = window.__WAFFLEBASE_SHARE__;

    first();
    expect(window.__WAFFLEBASE_SHARE__).toBe(current);
    second();
    expect(window.__WAFFLEBASE_SHARE__).toBeUndefined();
  });

  test('sign-out revokes the device before the session ends', async () => {
    localStorage.setItem(KEY, DEVICE);
    stubLocation();
    const { logout } = await import('../../src/api/auth.ts');

    await logout({ showSuccessToast: false });

    expect(calls.map((c) => [c.init.method, c.url])).toEqual([
      ['DELETE', `${BACKEND}/auth/share-tokens/${DEVICE}`],
      ['POST', `${BACKEND}/auth/logout`],
    ]);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  test('sign-out without a minted token sends no revoke', async () => {
    stubLocation();
    const { logout } = await import('../../src/api/auth.ts');

    await logout({ showSuccessToast: false });

    expect(calls.map((c) => c.init.method)).toEqual(['POST']);
  });

  test('a failing revoke does not block sign-out', async () => {
    localStorage.setItem(KEY, DEVICE);
    stubLocation();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        if (init.method === 'DELETE') throw new TypeError('offline');
        return new Response(null, { status: 204 });
      }),
    );
    const { logout } = await import('../../src/api/auth.ts');

    await logout({ showSuccessToast: false });

    expect(calls.map((c) => c.init.method)).toEqual(['DELETE', 'POST']);
    // Kept, so the next sign-out tries the revoke again.
    expect(localStorage.getItem(KEY)).toBe(DEVICE);
  });

  test('a hanging revoke does not block sign-out', async () => {
    localStorage.setItem(KEY, DEVICE);
    stubLocation();
    let revokeSignal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit) => {
        calls.push({ url, init });
        if (init.method === 'DELETE') {
          revokeSignal = init.signal ?? undefined;
          return new Promise<Response>(() => {});
        }
        return Promise.resolve(new Response(null, { status: 204 }));
      }),
    );
    vi.useFakeTimers();
    try {
      const { logout } = await import('../../src/api/auth.ts');
      const { REVOKE_TIMEOUT_MS } = await import(
        '../../src/api/share-tokens.ts'
      );

      let finished = false;
      const signingOut = logout({ showSuccessToast: false }).then(() => {
        finished = true;
      });

      await vi.advanceTimersByTimeAsync(REVOKE_TIMEOUT_MS - 1);
      expect(finished).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await signingOut;

      expect(finished).toBe(true);
      expect(revokeSignal?.aborted).toBe(true);
      expect(calls.map((c) => c.init.method)).toEqual(['DELETE', 'POST']);
    } finally {
      vi.useRealTimers();
    }
  });
});
