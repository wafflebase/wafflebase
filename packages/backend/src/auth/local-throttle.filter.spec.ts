import type { ArgumentsHost } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { LocalThrottleFilter } from './local-throttle.filter';

describe('LocalThrottleFilter', () => {
  const saved = process.env.FRONTEND_URL;
  beforeEach(() => {
    process.env.FRONTEND_URL = 'https://office.example.com';
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = saved;
  });

  function redirectFor(body: unknown): unknown[] {
    const redirect = jest.fn();
    const host = {
      switchToHttp: () => ({
        getRequest: () => ({ body }),
        getResponse: () => ({ redirect }),
      }),
    } as unknown as ArgumentsHost;
    new LocalThrottleFilter().catch(new ThrottlerException(), host);
    return redirect.mock.calls[0] as unknown[];
  }
  const LOGIN =
    'https://office.example.com/login?error=local_too_many_attempts';

  it('returns to the sign-in page, keeping a safe return path', () => {
    expect(redirectFor({ returnTo: '/d/1' })).toEqual([
      303,
      `${LOGIN}&returnTo=%2Fd%2F1`,
    ]);
    expect(redirectFor({ returnTo: 'https://evil.test' })).toEqual([
      303,
      LOGIN,
    ]);
    expect(redirectFor(undefined)).toEqual([303, LOGIN]);
  });

  it('keeps a sign-up on its way to the invite', () => {
    expect(redirectFor({ inviteToken: 'tok' })).toEqual([
      303,
      `${LOGIN}&returnTo=%2Finvite%2Ftok`,
    ]);
  });
});
