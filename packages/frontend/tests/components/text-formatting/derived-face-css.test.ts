import { describe, expect, it } from 'vitest';
import { derivedFaceCss } from '../../../src/components/text-formatting/derived-face-css.ts';

const rule = (label: string, family: string, weight: number, file: string, range: string) =>
  `${label && `/* ${label} */\n`}@font-face {\n  font-family: '${family}';\n  font-style: normal;\n  font-weight: ${weight};\n`
  + `  src: url(https://fonts.gstatic.com/${file}.woff2) format('woff2');\n  unicode-range: ${range};\n}\n`;

const CSS = [
  rule('', 'Demo KR', 400, 'slice', 'U+AC00-AC01'),
  rule('latin', 'Demo KR', 400, 'latin', 'U+0000-00FF'),
  rule('', 'Demo KR', 700, 'slice-bold', 'U+AC00-AC01'),
  rule('latin', 'Demo KR', 700, 'latin-bold', 'U+0000-00FF'),
  rule('latin', 'Other', 400, 'other', 'U+0000-00FF'),
].join('');

const make = (face: Parameters<typeof derivedFaceCss>[3]) =>
  derivedFaceCss(CSS, 'Demo KR', 'Ours', face).split('\n').filter(Boolean);

describe('derivedFaceCss', () => {
  it('scales every character by the weight of the rule', () => {
    const rules = make({ sources: [], scale: { all: { 400: 96, 700: 95 } } });
    expect(rules.map((r) => /size-adjust: (\d+)%/.exec(r)?.[1])).toEqual(['96', '96', '95', '95']);
  });

  it('scales Hangul and the space apart from the letters, keeping both weights', () => {
    const rules = make({ sources: [], scale: { hangul: { 400: 104, 700: 101 }, space: 144 } });
    expect(rules).toHaveLength(6);
    expect(rules.every((r) => r.includes('font-family: "Ours"') && !r.includes('Demo KR'))).toBe(true);
    expect(rules[0]).toContain('slice.woff2');
    expect(rules[0]).toContain('size-adjust: 104%');
    expect(rules[1]).not.toContain('size-adjust');
    expect(rules[2]).toContain('size-adjust: 101%');
    // After the rule of the letters, which has the space too.
    expect(rules[5]).toMatch(/latin-bold.*font-weight: 700|font-weight: 700.*latin-bold/);
    expect(rules[5]).toContain('size-adjust: 144%; unicode-range: U+0020, U+00A0');
    expect(rules[5]).not.toContain('U+0000-00FF');
  });

  it('knows a numbered or named slice of Hangul too', () => {
    for (const label of ['[7]', 'korean']) {
      const css = rule(label, 'Demo KR', 400, 'slice', 'U+AC00-AC01');
      expect(derivedFaceCss(css, 'Demo KR', 'Ours', { sources: [], scale: { hangul: { 400: 104 } } })).toContain('104%');
    }
  });

  it('serves one weight, which the browser may embolden unless it is bold', () => {
    const light = make({ sources: [], weight: 400 });
    expect(light).toHaveLength(2);
    expect(light.join()).not.toContain('font-weight');
    const bold = make({ sources: [], weight: 700, bold: true });
    expect(bold[1]).toContain('latin-bold.woff2');
    expect(bold[1]).toContain('font-weight: 1 1000');
  });

  it('is empty when the stylesheet has no such face', () => {
    expect(make({ sources: [], weight: 300 })).toEqual([]);
  });
});
