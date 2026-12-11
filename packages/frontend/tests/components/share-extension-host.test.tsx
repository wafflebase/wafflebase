import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { ShareExtensionHost } from '@/components/share-extension-host';
import type { User } from '@/types/users';

/**
 * `PrivateRoute` renders the host only while signed in, so the global the
 * iOS shell calls exists exactly as long as the host is mounted, and answers
 * with the user it currently renders.
 */
function user(username: string): User {
  return {
    id: 1,
    authProvider: 'github',
    username,
    email: `${username}@example.com`,
    photo: '',
  };
}

function inIosShell(): void {
  vi.stubGlobal('__WAFFLEBASE_DESKTOP__', { platform: 'ios' });
}

afterEach(() => {
  delete window.__WAFFLEBASE_SHARE__;
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('ShareExtensionHost', () => {
  it('installs nothing outside the iOS app', () => {
    const { unmount } = render(<ShareExtensionHost user={user('ada')} />);
    expect(window.__WAFFLEBASE_SHARE__).toBeUndefined();
    unmount();
  });

  it('installs the bridge while mounted and removes it on unmount', () => {
    inIosShell();
    const { unmount } = render(<ShareExtensionHost user={user('ada')} />);
    expect(typeof window.__WAFFLEBASE_SHARE__?.mintToken).toBe('function');
    unmount();
    expect(window.__WAFFLEBASE_SHARE__).toBeUndefined();
  });

  it('answers with the user it renders now', async () => {
    inIosShell();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({ token: 'wfs_x', expiresAt: '2027-01-10T00:00:00Z' }),
          { status: 201 },
        ),
      ),
    );
    const { rerender, unmount } = render(
      <ShareExtensionHost user={user('ada')} />,
    );
    rerender(<ShareExtensionHost user={user('grace')} />);

    const grant = await window.__WAFFLEBASE_SHARE__!.mintToken('device-1');

    expect(grant?.user).toEqual({ name: 'grace', email: 'grace@example.com' });
    unmount();
  });
});
