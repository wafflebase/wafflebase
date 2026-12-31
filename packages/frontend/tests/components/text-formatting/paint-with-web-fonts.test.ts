// @vitest-environment jsdom
/**
 * A picture painted once has nobody to paint it again when a font lands, so
 * the last paint must come after every stylesheet and face it asked for.
 */
import { afterEach, expect, test, vi } from 'vitest';
import { resolveFontFamily } from '@wafflebase/docs';
import { paintWithWebFonts } from '../../../src/components/text-formatting/font-catalog.ts';

const links = () => [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')];
const turn = () => new Promise((resolve) => setTimeout(resolve));

afterEach(() => {
  for (const link of links()) link.remove();
  Reflect.deleteProperty(document, 'fonts');
});

test('the last paint follows the bootstrap fonts and those the text asked for', async () => {
  const fonts = Object.assign(new EventTarget(), { status: 'loaded', ready: Promise.resolve() });
  Object.defineProperty(document, 'fonts', { value: fonts, configurable: true });

  const log: string[] = [];
  const done = vi.fn();
  const painted = paintWithWebFonts(() => {
    log.push('paint');
    resolveFontFamily('돋움체');
  }).then(done);

  await turn();
  expect(log).toEqual([]);
  const [bootstrap] = links();
  expect(bootstrap.href).toContain('Noto%20Sans%20KR');
  bootstrap.dispatchEvent(new Event('load'));

  await turn();
  expect(log).toEqual(['paint']);
  const asked = links().filter((link) => link !== bootstrap);
  expect(asked.map((link) => link.dataset.wafflebaseFont)).toContain('Nanum Gothic Coding');
  expect(done).not.toHaveBeenCalled();
  log.push('stylesheet');
  for (const link of asked) link.dispatchEvent(new Event('load'));

  await painted;
  expect(log.lastIndexOf('paint')).toBeGreaterThan(log.indexOf('stylesheet'));
});

test('the last paint follows a face that is still loading', async () => {
  let land = () => {};
  const fonts = Object.assign(new EventTarget(), {
    status: 'loaded',
    ready: Promise.resolve() as Promise<void>,
  });
  Object.defineProperty(document, 'fonts', { value: fonts, configurable: true });

  let paints = 0;
  let paintsAtLanding = 0;
  const done = vi.fn();
  const painted = paintWithWebFonts(() => {
    // The first paint is what asks for the face.
    if (paints++ > 0) return;
    fonts.status = 'loading';
    fonts.ready = new Promise((resolve) => {
      land = () => {
        fonts.status = 'loaded';
        paintsAtLanding = paints;
        resolve();
      };
    });
  }).then(done);
  for (const link of links()) link.dispatchEvent(new Event('load'));

  await turn();
  expect(paints).toBeGreaterThan(0);
  expect(done).not.toHaveBeenCalled();
  land();
  await painted;
  expect(paints).toBeGreaterThan(paintsAtLanding);
});
