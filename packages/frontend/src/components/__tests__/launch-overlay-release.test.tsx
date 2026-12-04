import { act, render, screen } from '@testing-library/react';
import { lazy, Suspense, type ComponentType } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The iOS app opens on `/login`, which sends a signed-in user on with a
 * `<Navigate>`. The router runs that navigation as a transition, so while the
 * next route's chunk loads React keeps showing the redirect — which renders
 * nothing — with no `Loader` mounted. The launch must not crossfade into
 * that blank screen, only into the destination once it renders.
 */
describe('LaunchOverlayRelease', () => {
  const nextFrame = () =>
    new Promise<void>((done) => requestAnimationFrame(() => done()));

  const html = document.documentElement;
  const leaving = () => html.classList.contains('launch-leaving');

  afterEach(() => {
    html.classList.remove('launch-ios', 'launch-leaving');
    document.getElementById('launch-backdrop')?.remove();
    window.history.replaceState(null, '', '/');
  });

  it('holds the launch through a redirect until the target renders', async () => {
    vi.resetModules();
    window.history.replaceState(null, '', '/');
    const backdrop = document.createElement('div');
    backdrop.id = 'launch-backdrop';
    backdrop.style.paddingTop = '62px';
    document.body.appendChild(backdrop);
    html.classList.add('launch-ios');
    const { LaunchOverlayRelease } = await import('../launch-overlay-release');
    const { Loader } = await import('../loader');
    (await import('@/lib/launch-overlay')).startLaunchOverlay();

    let load!: (page: { default: ComponentType }) => void;
    const Target = lazy(
      () => new Promise<{ default: ComponentType }>((done) => (load = done)),
    );

    render(
      <BrowserRouter>
        <LaunchOverlayRelease />
        <Suspense fallback={<Loader />}>
          <Routes>
            <Route path="/" element={<Navigate to="/next" replace />} />
            <Route path="/next" element={<Target />} />
          </Routes>
        </Suspense>
      </BrowserRouter>,
    );
    await act(async () => {
      await nextFrame();
      await nextFrame();
    });
    expect(window.location.pathname).toBe('/next');
    expect(leaving()).toBe(false);

    await act(async () => load({ default: () => <p>Documents</p> }));
    expect(screen.getByText('Documents')).toBeInTheDocument();
    await act(nextFrame);
    await act(nextFrame);
    expect(leaving()).toBe(true);
  });
});
