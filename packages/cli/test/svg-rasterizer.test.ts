import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { describe, expect, it } from 'vitest';
import { imageNaturalSize } from '@wafflebase/core/image-size';
import { createSvgRasterizer, safeSvg } from '../src/slides/svg-rasterizer.js';

const NS = 'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"';
const bytes = (s: string) => new TextEncoder().encode(s);
const svg = (body: string, attrs = 'viewBox="0 0 10 20"') => bytes(`<svg ${NS} ${attrs}>${body}</svg>`);
const red = '<rect width="10" height="20" fill="red"/>';
const png = (w: number, h: number) =>
  new Resvg(`<svg ${NS} width="${w}" height="${h}"/>`).render().asPng();
const image = (href: string) => `<image width="10" height="20" xlink:href="${href}"/>`;

const rasterizeSvg = createSvgRasterizer();

describe('createSvgRasterizer', () => {
  it('covers the asked size at the drawing\'s own aspect ratio', async () => {
    const out = await rasterizeSvg({ svg: svg(red), width: 100, height: 100 });
    expect(out?.mime).toBe('image/png');
    expect(imageNaturalSize(out!.bytes)).toEqual({ w: 100, h: 200 });
  });

  it('caps the longest side', async () => {
    const out = await rasterizeSvg({ svg: svg(red), width: 4096, height: 4096 });
    expect(imageNaturalSize(out!.bytes)?.h).toBe(4096);
  });

  it('stops an SVG that takes too long, and draws no other after it', async () => {
    const blurs = '<rect width="10" height="20" filter="url(#f)"/>'.repeat(300);
    const slow = svg(`<filter id="f"><feGaussianBlur stdDeviation="3"/></filter>${blurs}`);
    const draw = createSvgRasterizer(1500);
    const start = Date.now();
    await expect(draw({ svg: slow, width: 2000, height: 4000 })).rejects.toThrow();
    expect(Date.now() - start).toBeLessThan(10_000);
    expect(await draw({ svg: svg(red), width: 10, height: 20 })).toBeUndefined();
  }, 30_000);

  it('never draws a file from this machine', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wfb-svg-'));
    try {
      const secret = join(dir, 'secret.png');
      writeFileSync(secret, png(4, 4));
      // The reason for the check: resvg itself does open the path.
      const raw = new Resvg(new TextDecoder().decode(svg(image(secret))));
      expect(raw.render().width).toBe(10);
      expect(await rasterizeSvg({ svg: svg(image(secret)), width: 10, height: 20 })).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('safeSvg', () => {
  it('refuses more filter steps than a drawing needs', () => {
    const steps = (n: number) => svg(`<filter id="f">${'<feOffset dx="1"/>'.repeat(n)}</filter>${red}`);
    expect(safeSvg(steps(20))).toBeDefined();
    expect(safeSvg(steps(1000))).toBeUndefined();
  });

  const inline = `data:image/png;base64,${png(4, 4).toString('base64')}`;

  it('keeps inline bitmaps, gradients and local references', () => {
    expect(safeSvg(svg(`${image(inline)}<g id="a"/><use xlink:href="#a"/>`))).toContain('<image');
  });

  it.each([
    ['a path', image('/etc/x.png')],
    ['a relative path', image('x.png')],
    ['a file URL', image('file:///etc/x.png')],
    ['a remote URL', image('https://attacker.example/x.png')],
    ['a nested SVG', image('data:image/svg+xml;base64,PHN2Zy8+')],
    ['a plain href', '<image href="/etc/x.png"/>'],
    ['another XLink prefix', '<image xmlns:q="http://www.w3.org/1999/xlink" q:href="/etc/x.png"/>'],
    ['a filter image', `<filter id="f"><feImage xlink:href="/etc/x.png"/></filter>`],
    ['a costly filter', '<filter id="f"><feTurbulence numOctaves="999999999"/></filter>'],
    ['an inline bitmap that is not one', image('data:image/png;base64,AAAA')],
  ])('refuses %s', (_name, body) => {
    expect(safeSvg(svg(body))).toBeUndefined();
  });

  it('refuses entities, other documents and oversized files', () => {
    expect(safeSvg(bytes(`<!DOCTYPE svg [<!ENTITY a "/etc/x.png">]><svg ${NS}>${image('&a;')}</svg>`))).toBeUndefined();
    expect(safeSvg(bytes('<html xmlns="http://www.w3.org/1999/xhtml"/>'))).toBeUndefined();
    expect(safeSvg(new Uint8Array(8 * 1024 * 1024 + 1))).toBeUndefined();
  });

  it('refuses bitmaps that decode to too many pixels', () => {
    const bomb = Buffer.from(png(4, 4));
    bomb.writeUInt32BE(60_000, 16);
    bomb.writeUInt32BE(60_000, 20);
    expect(safeSvg(svg(image(`data:image/png;base64,${bomb.toString('base64')}`)))).toBeUndefined();
  });
});
