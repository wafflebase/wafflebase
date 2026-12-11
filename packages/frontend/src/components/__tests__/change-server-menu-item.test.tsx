/**
 * The iOS app has no menu bar, so the account menu carries its way back to
 * the bundled server picker. Only the iOS shell's marker shows it: the
 * desktop app has the command in its app menu, and a browser has no picker.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  DropdownMenu,
  DropdownMenuContent,
} from '@/components/ui/dropdown-menu';
import { ChangeServerMenuItem } from '@/components/change-server-menu-item';
import { IOS_SERVER_PICKER_URL, isIosShell } from '@/lib/ios-shell';
import { SHARE_DEVICE_ID_KEY } from '@/api/share-tokens';

type Marked = {
  __WAFFLEBASE_DESKTOP__?: unknown;
  __WAFFLEBASE_APNS__?: unknown;
};

function mark(marker: unknown) {
  (window as Marked).__WAFFLEBASE_DESKTOP__ = marker;
}

function renderOpenMenu() {
  render(
    <DropdownMenu open>
      <DropdownMenuContent>
        <ChangeServerMenuItem />
      </DropdownMenuContent>
    </DropdownMenu>,
  );
  return screen.queryByRole('menuitem', { name: 'Change server…' });
}

afterEach(() => {
  delete (window as Marked).__WAFFLEBASE_DESKTOP__;
  delete (window as Marked).__WAFFLEBASE_APNS__;
  localStorage.removeItem(SHARE_DEVICE_ID_KEY);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('isIosShell', () => {
  it("is true only for the iOS shell's marker", () => {
    expect(isIosShell()).toBe(false);
    mark({ version: '0.6.20', platform: 'ios' });
    expect(isIosShell()).toBe(true);
    for (const platform of ['macos', 'windows', 'linux', undefined]) {
      mark({ version: '0.6.20', platform });
      expect(isIosShell()).toBe(false);
    }
    // A shell from before the marker named its platform.
    mark({ version: '0.6.19' });
    expect(isIosShell()).toBe(false);
  });
});

describe('ChangeServerMenuItem', () => {
  it('is absent in a browser and in the desktop app', () => {
    expect(renderOpenMenu()).toBeNull();
  });

  it('is absent in the macOS app', () => {
    mark({ version: '0.6.20', platform: 'macos' });
    expect(renderOpenMenu()).toBeNull();
  });

  it('opens the bundled picker in the iOS app', async () => {
    mark({ version: '0.6.20', platform: 'ios' });
    const assign = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({
      ...window.location,
      assign,
    });
    const item = renderOpenMenu();
    expect(item).not.toBeNull();
    fireEvent.click(item!);
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('tauri://localhost/index.html'),
    );
    expect(IOS_SERVER_PICKER_URL).toBe('tauri://localhost/index.html');
  });

  it('unregisters this device from the server it leaves, first', async () => {
    mark({ version: '0.6.20', platform: 'ios' });
    const token = 'ab'.repeat(32);
    (window as Marked).__WAFFLEBASE_APNS__ = { token, environment: 'sandbox' };
    const order: string[] = [];
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      order.push(`${init?.method} ${url}`);
      return Promise.resolve(new Response(null, { status: 204 }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const assign = vi.fn(() => order.push('navigate'));
    vi.spyOn(window, 'location', 'get').mockReturnValue({
      ...window.location,
      assign,
    });

    fireEvent.click(renderOpenMenu()!);

    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(order).toEqual([
      expect.stringMatching(new RegExp(`^DELETE .*/push/devices/${token}$`)),
      'navigate',
    ]);
  });

  it("revokes this device's share token alongside the unregister", async () => {
    mark({ version: '0.6.20', platform: 'ios' });
    const token = 'ab'.repeat(32);
    (window as Marked).__WAFFLEBASE_APNS__ = { token, environment: 'sandbox' };
    localStorage.setItem(SHARE_DEVICE_ID_KEY, 'device-1');
    const order: string[] = [];
    const settle: Array<() => void> = [];
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      order.push(`${init?.method} ${url}`);
      return new Promise<Response>((resolve) =>
        settle.push(() => resolve(new Response(null, { status: 204 }))),
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    const assign = vi.fn(() => order.push('navigate'));
    vi.spyOn(window, 'location', 'get').mockReturnValue({
      ...window.location,
      assign,
    });

    fireEvent.click(renderOpenMenu()!);

    // Both requests start before either settles: side by side, not in turn.
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(assign).not.toHaveBeenCalled();
    settle.forEach((resolve) => resolve());

    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(order).toEqual([
      expect.stringMatching(new RegExp(`^DELETE .*/push/devices/${token}$`)),
      expect.stringMatching(/^DELETE .*\/auth\/share-tokens\/device-1$/),
      'navigate',
    ]);
    expect(localStorage.getItem(SHARE_DEVICE_ID_KEY)).toBeNull();
  });
});
