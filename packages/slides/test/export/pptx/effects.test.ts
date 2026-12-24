import { describe, expect, it } from 'vitest';
import type { Effects } from '../../../src/model/element';
import { effectsToXml } from '../../../src/export/pptx/effects';

const color = { kind: 'srgb', value: '#112233' } as const;

describe('effectsToXml', () => {
  it('adds nothing to a shadow the app made', () => {
    const xml = effectsToXml({ shadow: { color, opacity: 0.5, angle: 0, distance: 8, blur: 4 } });
    expect(xml).toMatch(/^<a:effectLst><a:outerShdw blurRad="\d+" dist="\d+" dir="0">/);
  });

  it('writes valid numbers whatever is stored', () => {
    for (const junk of [NaN, Infinity, 'x', null, -1e300, 1e300, {}]) {
      const shade = { color, opacity: junk, angle: junk, distance: junk, blur: junk };
      const xml = effectsToXml({
        shadow: { ...shade, scaleX: junk, scaleY: junk, skewX: junk, skewY: junk },
        glow: { color, opacity: junk, radius: junk },
        innerShadow: shade,
        softEdge: { radius: junk },
        reflection: { opacity: junk, distance: junk, size: junk },
      } as unknown as Effects);
      for (const [, name, value] of xml.matchAll(/ (\w+)="([^"]*)"/g)) {
        if (name !== 'val' && name !== 'algn') expect(value, name).toMatch(/^-?\d{1,10}$/);
      }
    }
  });
});
