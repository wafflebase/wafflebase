/**
 * On a phone a document's header leads with Back instead of the sidebar
 * trigger: the detail page is a drill-down screen, and inside a document the
 * sidebar was mostly opened to leave it. Back retraces the in-app history
 * when there is some, and otherwise — a deep link — goes up to the
 * document's list.
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

vi.mock('@/components/ui/sidebar', () => ({
  SidebarTrigger: () => <button type="button">Toggle Sidebar</button>,
}));
vi.mock('@/components/notifications/notification-bell', () => ({
  NotificationBell: () => null,
}));
vi.mock('@/components/sync-status/sync-status-chip', () => ({
  SyncStatusChip: () => null,
}));
const viewport = vi.hoisted(() => ({ mobile: true }));
vi.mock('@/hooks/use-mobile', () => ({
  useIsMobile: () => viewport.mobile,
}));

import { GuardRegistryContext } from '@/components/navigation-guard/use-navigation-guard';
import { SiteHeader } from '../site-header';

function renderHeader(
  backTo: string | null | undefined,
  backMode?: "history" | "up",
) {
  const traverse = vi.fn();
  render(
    <GuardRegistryContext.Provider value={{ register: () => () => {}, traverse }}>
      <MemoryRouter initialEntries={['/d/doc-1']}>
        <Routes>
          <Route
            path="/d/:id"
            element={
              <SiteHeader title="Budget" backTo={backTo} backMode={backMode} />
            }
          />
          <Route path="/w/acme/documents" element={<p>Documents list</p>} />
        </Routes>
      </MemoryRouter>
    </GuardRegistryContext.Provider>,
  );
  return { traverse };
}

const setRouterIndex = (idx: number | undefined) =>
  window.history.replaceState(idx === undefined ? null : { idx }, '');

afterEach(() => {
  viewport.mobile = true;
  setRouterIndex(undefined);
});

describe('SiteHeader Back on a phone', () => {
  it('replaces the sidebar trigger with Back on a detail page', () => {
    renderHeader('/w/acme/documents');

    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Toggle Sidebar' })).toBeNull();
  });

  it('retraces the in-app history when there is an entry behind this one', async () => {
    setRouterIndex(2);
    const { traverse } = renderHeader('/w/acme/documents');

    await userEvent.click(screen.getByRole('button', { name: 'Back' }));

    expect(traverse).toHaveBeenCalledWith(-1);
    expect(screen.queryByText('Documents list')).toBeNull();
  });

  // A shared link or a notification opens the document cold: going back
  // through the browser would leave the app, so Back goes up instead.
  it('goes up to the documents list from a deep link', async () => {
    setRouterIndex(0);
    const { traverse } = renderHeader('/w/acme/documents');

    await userEvent.click(screen.getByRole('button', { name: 'Back' }));

    expect(traverse).not.toHaveBeenCalled();
    expect(screen.getByText('Documents list')).toBeInTheDocument();
  });

  // A viewer whose own controls push entries (the image viewer's prev and
  // next) asks for "up": Back closes it, as its Esc and desktop button do,
  // instead of stepping back through every image seen.
  it('goes up even with history behind when the page asks for up', async () => {
    setRouterIndex(3);
    const { traverse } = renderHeader('/w/acme/documents', 'up');

    await userEvent.click(screen.getByRole('button', { name: 'Back' }));

    expect(traverse).not.toHaveBeenCalled();
    expect(screen.getByText('Documents list')).toBeInTheDocument();
  });

  it('stays inert on a deep link until the list it would go to is known', () => {
    renderHeader(null);

    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
  });

  it('keeps the sidebar trigger on a page that names no way back', () => {
    renderHeader(undefined);

    expect(screen.getByRole('button', { name: 'Toggle Sidebar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('keeps the sidebar trigger on a wide viewport', () => {
    viewport.mobile = false;
    renderHeader('/w/acme/documents');

    expect(screen.getByRole('button', { name: 'Toggle Sidebar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });
});
