import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

function Menu(props: { onOpenChange?: (open: boolean) => void }) {
  return (
    <DropdownMenu onOpenChange={props.onOpenChange}>
      <DropdownMenuTrigger>More</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem>Rename</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function pointerDown(el: Element, pointerType: string) {
  fireEvent.pointerDown(el, { pointerType, button: 0, ctrlKey: false });
}

const menu = () => screen.queryByRole('menu');

describe('DropdownMenuTrigger on touch', () => {
  it('does not open when a finger lands, so a swipe through it scrolls', () => {
    render(<Menu />);
    pointerDown(screen.getByText('More'), 'touch');
    // A pan never produces the click: nothing opens.
    expect(menu()).toBeNull();
  });

  it('opens on the tap that lifts', () => {
    const onOpenChange = vi.fn();
    render(<Menu onOpenChange={onOpenChange} />);
    const trigger = screen.getByText('More');
    pointerDown(trigger, 'touch');
    fireEvent.click(trigger);
    expect(menu()).not.toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
  });

  it('opens as the finger lifts, without waiting for a click', () => {
    render(<Menu />);
    const trigger = screen.getByText('More');
    pointerDown(trigger, 'touch');
    fireEvent.pointerUp(trigger, { pointerType: 'touch' });
    expect(menu()).not.toBeNull();
    // The click that follows the lift does not toggle it shut again.
    fireEvent.click(trigger);
    expect(menu()).not.toBeNull();
  });

  it('stays shut when the browser takes the touch for a scroll', () => {
    render(<Menu />);
    const trigger = screen.getByText('More');
    pointerDown(trigger, 'touch');
    fireEvent.pointerCancel(trigger, { pointerType: 'touch' });
    fireEvent.pointerUp(trigger, { pointerType: 'touch' });
    fireEvent.click(trigger);
    expect(menu()).toBeNull();
  });

  it('treats a pen like a finger', () => {
    render(<Menu />);
    const trigger = screen.getByText('More');
    pointerDown(trigger, 'pen');
    expect(menu()).toBeNull();
    fireEvent.click(trigger);
    expect(menu()).not.toBeNull();
  });

  it('keeps the mouse opening on press', () => {
    render(<Menu />);
    pointerDown(screen.getByText('More'), 'mouse');
    expect(menu()).not.toBeNull();
  });

  it('does not toggle on a click that no touch preceded', async () => {
    render(<Menu />);
    const trigger = screen.getByText('More');
    // A keyboard or synthetic click alone leaves Radix in charge.
    fireEvent.click(trigger);
    expect(menu()).toBeNull();
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    expect(menu()).not.toBeNull();
  });

  it('honours a controlled open prop', () => {
    function Controlled() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <span data-testid="state">{String(open)}</span>
          <DropdownMenu open={open} onOpenChange={setOpen}>
            <DropdownMenuTrigger>More</DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem>Rename</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      );
    }
    render(<Controlled />);
    const trigger = screen.getByText('More');
    pointerDown(trigger, 'touch');
    act(() => {
      fireEvent.click(trigger);
    });
    expect(screen.getByTestId('state').textContent).toBe('true');
    expect(menu()).not.toBeNull();
  });
});
