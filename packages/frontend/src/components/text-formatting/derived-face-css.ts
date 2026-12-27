import type { DerivedFace } from '@wafflebase/docs';

/**
 * The `@font-face` rules of `family` in a Google Fonts stylesheet, rewritten to
 * serve `name`: one weight only, or scaled to the widths of another font. The
 * files stay the same ones.
 */
export function derivedFaceCss(css: string, family: string, name: string, face: DerivedFace): string {
  const { weight, bold, scale = {} } = face;
  const rules: string[] = [];
  const spaces: string[] = [];
  // Google labels the rules of a script; the slices of a CJK font have none, or a number.
  for (const [, label = '', body] of css.matchAll(/(?:\/\*\s*(.*?)\s*\*\/\s*)?@font-face\s*\{([^}]*)\}/g)) {
    if (descriptor(body, 'font-family')?.replace(/['"]/g, '') !== family) continue;
    const cut = Number(descriptor(body, 'font-weight'));
    if (weight !== undefined && cut !== weight) continue;
    const rule = (percent: number | undefined, range?: string) => {
      const kept = body
        .split(';')
        .map((line) => line.trim())
        .filter((line) => line && !/^font-family:/.test(line)
          // Without a weight it counts as regular, so bold text is emboldened.
          && !(weight !== undefined && /^font-weight:/.test(line))
          && !(range && /^unicode-range:/.test(line)));
      return `@font-face { ${[
        `font-family: ${JSON.stringify(name)}`,
        ...kept,
        ...(bold ? ['font-weight: 1 1000'] : []),
        ...(percent ? [`size-adjust: ${percent}%`] : []),
        ...(range ? [`unicode-range: ${range}`] : []),
      ].join('; ')} }`;
    };
    rules.push(rule((/^(?:|\[\d+\]|korean)$/.test(label) && scale.hangul?.[cut]) || scale.all?.[cut]));
    if (scale.space && label === 'latin') spaces.push(rule(scale.space, 'U+0020, U+00A0'));
  }
  // Of two rules with a character the later one wins.
  return [...rules, ...spaces].join('\n');
}

function descriptor(body: string, name: string): string | undefined {
  return new RegExp(`(?:^|[;\\s])${name}:\\s*([^;]+)`).exec(body)?.[1].trim();
}
