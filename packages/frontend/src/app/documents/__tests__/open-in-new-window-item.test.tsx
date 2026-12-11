/**
 * A document list row opens its document beside the list: a new tab in a
 * browser, a new window in the desktop app (its shell turns a same-origin
 * new-window request into one of its own windows), nothing in the iOS app.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  DropdownMenu,
  DropdownMenuContent,
} from '@/components/ui/dropdown-menu';
import { OpenInNewWindowItem } from '../open-in-new-window-item';

type Marked = { __WAFFLEBASE_DESKTOP__?: unknown };

function mark(platform: string) {
  (window as Marked).__WAFFLEBASE_DESKTOP__ = { version: '0.6.23', platform };
}

function renderOpenMenu(basename?: string) {
  render(
    <MemoryRouter basename={basename} initialEntries={[`${basename ?? ''}/`]}>
      <DropdownMenu open>
        <DropdownMenuContent>
          <OpenInNewWindowItem path="/d/7" />
        </DropdownMenuContent>
      </DropdownMenu>
    </MemoryRouter>,
  );
  return screen.queryAllByRole('menuitem');
}

afterEach(() => {
  delete (window as Marked).__WAFFLEBASE_DESKTOP__;
  vi.restoreAllMocks();
});

describe('OpenInNewWindowItem', () => {
  it('opens a new tab in a browser', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const [item] = renderOpenMenu();
    expect(item.textContent).toBe('Open in new tab');
    fireEvent.click(item);
    expect(open).toHaveBeenCalledWith('/d/7', '_blank', 'noopener');
  });

  it('opens a new window in the desktop app', () => {
    mark('macos');
    const [item] = renderOpenMenu();
    expect(item.textContent).toBe('Open in new window');
  });

  it("keeps the router's basename in the URL it opens", () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    fireEvent.click(renderOpenMenu('/app')[0]);
    expect(open).toHaveBeenCalledWith('/app/d/7', '_blank', 'noopener');
  });

  it('is absent in the iOS app', () => {
    mark('ios');
    expect(renderOpenMenu()).toEqual([]);
  });
});
