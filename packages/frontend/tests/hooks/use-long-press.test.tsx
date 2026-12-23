import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LONG_PRESS_MS, useLongPress } from '@/hooks/use-long-press';

function Target(props: {
  onLongPress: () => void;
  onClick?: () => void;
  onOuterContextMenu?: () => void;
  enabled?: boolean;
}) {
  const hold = useLongPress(props.onLongPress, props.enabled ?? true);
  return (
    <div onContextMenu={props.onOuterContextMenu}>
      <button type="button" onClick={props.onClick} {...hold}>
        Row
      </button>
    </div>
  );
}

const touch = (x = 10, y = 10) => ({ touches: [{ clientX: x, clientY: y }] });

describe('useLongPress', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('fires once a finger rests for the hold time', () => {
    const onLongPress = vi.fn();
    render(<Target onLongPress={onLongPress} />);
    fireEvent.touchStart(screen.getByText('Row'), touch());
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it('drops a pending hold when it is disabled mid-press', () => {
    // A chat message's keyboard Delete disables the hook while a finger
    // may still be resting on it; the old timer must not fire into the
    // sheet afterwards.
    const onLongPress = vi.fn();
    const { rerender } = render(<Target onLongPress={onLongPress} />);
    fireEvent.touchStart(screen.getByText('Row'), touch());
    rerender(<Target onLongPress={onLongPress} enabled={false} />);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('cancels when the finger travels (a scroll)', () => {
    const onLongPress = vi.fn();
    render(<Target onLongPress={onLongPress} />);
    const row = screen.getByText('Row');
    fireEvent.touchStart(row, touch(10, 10));
    fireEvent.touchMove(row, touch(10, 40));
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it("fires once when Android's contextmenu follows the timer", () => {
    const onLongPress = vi.fn();
    render(<Target onLongPress={onLongPress} />);
    const row = screen.getByText('Row');
    fireEvent.touchStart(row, touch());
    vi.advanceTimersByTime(LONG_PRESS_MS);
    fireEvent.contextMenu(row);
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it('fires once when contextmenu beats the timer', () => {
    const onLongPress = vi.fn();
    render(<Target onLongPress={onLongPress} />);
    const row = screen.getByText('Row');
    fireEvent.touchStart(row, touch());
    fireEvent.contextMenu(row);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it('keeps a handled contextmenu from reaching the row around it', () => {
    const outer = vi.fn();
    render(<Target onLongPress={vi.fn()} onOuterContextMenu={outer} />);
    const row = screen.getByText('Row');
    fireEvent.touchStart(row, touch());
    fireEvent.contextMenu(row);
    expect(outer).not.toHaveBeenCalled();
  });

  it('swallows the click the lifted finger produces after a hold', () => {
    const onClick = vi.fn();
    render(<Target onLongPress={vi.fn()} onClick={onClick} />);
    const row = screen.getByText('Row');
    fireEvent.touchStart(row, touch());
    vi.advanceTimersByTime(LONG_PRESS_MS);
    fireEvent.touchEnd(row);
    fireEvent.click(row);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('lets a later click through when the lift produced none', () => {
    const onClick = vi.fn();
    render(<Target onLongPress={vi.fn()} onClick={onClick} />);
    const row = screen.getByText('Row');
    fireEvent.touchStart(row, touch());
    vi.advanceTimersByTime(LONG_PRESS_MS);
    fireEvent.touchEnd(row);
    // The menu is dismissed; a mouse or keyboard click is a new activation.
    vi.advanceTimersByTime(1000);
    fireEvent.click(row);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("swallows Android's contextmenu that lands just after the lift", () => {
    const onLongPress = vi.fn();
    render(<Target onLongPress={onLongPress} />);
    const row = screen.getByText('Row');
    fireEvent.touchStart(row, touch());
    vi.advanceTimersByTime(LONG_PRESS_MS);
    fireEvent.touchEnd(row);
    fireEvent.contextMenu(row);
    expect(onLongPress).toHaveBeenCalledTimes(1);
    // Well after, a right-click is a right-click again.
    vi.advanceTimersByTime(1000);
    fireEvent.contextMenu(row);
    expect(onLongPress).toHaveBeenCalledTimes(2);
  });

  it('opens on a mouse right-click without swallowing the next click', () => {
    const onLongPress = vi.fn();
    const onClick = vi.fn();
    render(<Target onLongPress={onLongPress} onClick={onClick} />);
    const row = screen.getByText('Row');
    fireEvent.contextMenu(row);
    expect(onLongPress).toHaveBeenCalledTimes(1);
    fireEvent.click(row);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
