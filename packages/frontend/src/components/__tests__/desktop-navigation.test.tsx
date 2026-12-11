/**
 * The desktop app's window has no toolbar, so the shared header carries Back
 * and Forward there — and only there: a browser has its own, the iOS app its
 * own UI, and a phone-width header needs the room for the title.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/components/ui/sidebar', () => ({
  SidebarTrigger: () => null,
}));
vi.mock('@/components/notifications/notification-bell', () => ({
  NotificationBell: () => null,
}));
const viewport = vi.hoisted(() => ({ mobile: false }));
vi.mock('@/hooks/use-mobile', () => ({
  useIsMobile: () => viewport.mobile,
}));

import { TooltipProvider } from '@/components/ui/tooltip';
import { SiteHeader } from '../site-header';
import { DesktopNavigation } from '../desktop-navigation';
import { NavigationGuardProvider } from '../navigation-guard/navigation-guard-provider';
import { useNavigationGuard } from '../navigation-guard/use-navigation-guard';
import { isDesktopAppShell } from '@/lib/desktop-shell';
import {
  handleHistoryMouseButton,
  publishHistoryAvailability,
  resetHistoryAvailability,
} from '@/lib/desktop-history';

type Marked = { __WAFFLEBASE_DESKTOP__?: unknown; navigation?: unknown };

function mark(platform?: string) {
  (window as Marked).__WAFFLEBASE_DESKTOP__ = { version: '0.6.23', platform };
}

function renderHeader() {
  return render(
    <TooltipProvider>
      <SiteHeader title="Budget" />
    </TooltipProvider>,
  );
}

afterEach(() => {
  delete (window as Marked).__WAFFLEBASE_DESKTOP__;
  delete (window as Marked).navigation;
  viewport.mobile = false;
  resetHistoryAvailability();
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('isDesktopAppShell', () => {
  it('is true for a computer shell, not for iOS or a browser', () => {
    expect(isDesktopAppShell()).toBe(false);
    for (const platform of ['macos', 'windows', 'linux']) {
      mark(platform);
      expect(isDesktopAppShell()).toBe(true);
    }
    // A shell from before the marker named its platform.
    mark(undefined);
    expect(isDesktopAppShell()).toBe(true);
    mark('ios');
    expect(isDesktopAppShell()).toBe(false);
  });
});

describe('SiteHeader Back / Forward', () => {
  it('is absent in a browser', () => {
    renderHeader();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Forward' })).toBeNull();
  });

  it('is absent in the iOS app', () => {
    mark('ios');
    renderHeader();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('is absent on a phone-width window', () => {
    mark('macos');
    viewport.mobile = true;
    renderHeader();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('shows both in the macOS app, disabled with nowhere to go', () => {
    mark('macos');
    renderHeader();
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Forward' })).toBeDisabled();

    act(() =>
      publishHistoryAvailability({ canGoBack: true, canGoForward: false }),
    );
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Forward' })).toBeDisabled();
  });

  it('goes back and forward through the session history', () => {
    mark('windows');
    publishHistoryAvailability({ canGoBack: true, canGoForward: true });
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => {});
    renderHeader();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(go).toHaveBeenLastCalledWith(-1);
    fireEvent.click(screen.getByRole('button', { name: 'Forward' }));
    expect(go).toHaveBeenLastCalledWith(1);
  });

  it('asks before leaving an editor with unsent edits', () => {
    mark('macos');
    // The tracker reads the router's index, which `MemoryRouter` does not
    // write to `history.state`.
    vi.spyOn(window.history, 'state', 'get').mockReturnValue({ idx: 1 });
    render(
      <MemoryRouter initialEntries={['/home', '/doc']} initialIndex={1}>
        <NavigationGuardProvider>
          <TooltipProvider>
            <DesktopNavigation />
            <UnsentEdits />
            <SiteHeader title="Budget" />
          </TooltipProvider>
        </NavigationGuardProvider>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('Leave without saving?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stay' }));
    expect(screen.getByTestId('path')).toHaveTextContent('/doc');

    // A side button goes through the same guard.
    fireEvent.mouseUp(window, { button: 3 });
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    expect(screen.getByTestId('path')).toHaveTextContent('/home');
  });
});

/** An editor holding unsent edits, and where the router is. */
function UnsentEdits() {
  const { pathname } = useLocation();
  useNavigationGuard(true, () => ({
    title: 'Leave without saving?',
    description: 'Your edits have not reached the server.',
    confirmLabel: 'Leave',
  }));
  return <span data-testid="path">{pathname}</span>;
}

/** A link that pushes, and the tracker the app mounts beside its routes. */
function Pusher() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate('/next')}>
      push
    </button>
  );
}

describe('DesktopNavigation', () => {
  it('tracks where the buttons can go from the router when there is no Navigation API', () => {
    mark('linux');
    // `MemoryRouter` keeps no `history.state`, so stand in for the index
    // `BrowserRouter` writes there.
    const state = vi.spyOn(window.history, 'state', 'get');
    state.mockReturnValue({ idx: 0 });
    render(
      <MemoryRouter>
        <TooltipProvider>
          <DesktopNavigation />
          <Pusher />
          <SiteHeader title="Budget" />
        </TooltipProvider>
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();

    state.mockReturnValue({ idx: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'push' }));
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Forward' })).toBeDisabled();
  });

  it('keeps Forward after a reload when there is no Navigation API', () => {
    mark('linux');
    // A → B → C, back to B, then a reload: the router restores B's index.
    vi.spyOn(window.history, 'state', 'get').mockReturnValue({ idx: 1 });
    window.sessionStorage.setItem('wafflebase:desktop-history-furthest', '2');
    render(
      <MemoryRouter>
        <TooltipProvider>
          <DesktopNavigation />
          <SiteHeader title="Budget" />
        </TooltipProvider>
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Forward' })).toBeEnabled();
  });

  it('prefers the Navigation API where there is one', () => {
    mark('macos');
    const nav = Object.assign(new EventTarget(), {
      canGoBack: false,
      canGoForward: true,
    });
    (window as Marked).navigation = nav;
    render(
      <MemoryRouter>
        <TooltipProvider>
          <DesktopNavigation />
          <SiteHeader title="Budget" />
        </TooltipProvider>
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Forward' })).toBeEnabled();

    nav.canGoBack = true;
    act(() => {
      nav.dispatchEvent(new Event('currententrychange'));
    });
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
  });

  it("turns a mouse's side buttons into Back and Forward in the app only", () => {
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => {});

    const browser = render(
      <MemoryRouter>
        <DesktopNavigation />
      </MemoryRouter>,
    );
    fireEvent.mouseUp(window, { button: 3 });
    expect(go).not.toHaveBeenCalled();
    browser.unmount();

    mark('windows');
    render(
      <MemoryRouter>
        <DesktopNavigation />
      </MemoryRouter>,
    );
    fireEvent.mouseUp(window, { button: 3 });
    expect(go).toHaveBeenLastCalledWith(-1);
    fireEvent.mouseUp(window, { button: 4 });
    expect(go).toHaveBeenLastCalledWith(1);
    // The primary, middle and secondary buttons are not navigation.
    for (const button of [0, 1, 2]) fireEvent.mouseUp(window, { button });
    expect(go).toHaveBeenCalledTimes(2);
  });

  it("cancels the webview's own side-button navigation", () => {
    const traverse = vi.fn();
    const event = new MouseEvent('mouseup', { button: 3, cancelable: true });
    handleHistoryMouseButton(event, traverse);
    expect(event.defaultPrevented).toBe(true);
    expect(traverse).toHaveBeenCalledWith(-1);
  });
});
