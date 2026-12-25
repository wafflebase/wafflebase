import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PREVIEW_RENDER_DELAY_MS,
  PREVIEW_RENDER_MAX_WAIT_MS,
  PreviewScheduler,
} from './preview-scheduler.js';

describe('PreviewScheduler', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('runs once, a delay after the last request', () => {
    const run = vi.fn();
    const scheduler = new PreviewScheduler(run);
    scheduler.schedule();
    vi.advanceTimersByTime(PREVIEW_RENDER_DELAY_MS - 1);
    scheduler.schedule();
    vi.advanceTimersByTime(PREVIEW_RENDER_DELAY_MS - 1);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(PREVIEW_RENDER_MAX_WAIT_MS * 2);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('does not wait past the maximum while requests keep coming', () => {
    const run = vi.fn();
    const scheduler = new PreviewScheduler(run);
    const step = PREVIEW_RENDER_DELAY_MS / 2;
    for (let t = 0; t < PREVIEW_RENDER_MAX_WAIT_MS; t += step) {
      expect(run).not.toHaveBeenCalled();
      scheduler.schedule();
      vi.advanceTimersByTime(step);
    }
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('flushes only a pending run', () => {
    const run = vi.fn();
    const scheduler = new PreviewScheduler(run);
    scheduler.flush();
    expect(run).not.toHaveBeenCalled();
    scheduler.schedule();
    scheduler.flush();
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(PREVIEW_RENDER_MAX_WAIT_MS * 2);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('runs nothing once cancelled', () => {
    const run = vi.fn();
    const scheduler = new PreviewScheduler(run);
    scheduler.schedule();
    scheduler.cancel();
    vi.advanceTimersByTime(PREVIEW_RENDER_MAX_WAIT_MS * 2);
    expect(run).not.toHaveBeenCalled();
  });
});
