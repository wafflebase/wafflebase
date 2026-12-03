import { describe, expect, it } from 'vitest';
import { palette } from '../../src/tokens/palette';
import { radius } from '../../src/tokens/radius';
import { semantic } from '../../src/tokens/semantic';
import { typography } from '../../src/tokens/typography';
import { colorThemes } from '../../src/tokens/themes';
import {
  renderTokensCss,
  renderTokensCssFrom,
  tokenBlocks,
  type TokenSources,
} from '../../scripts/build-css';

/** The module's own imports — what the CLI path renders from. */
const OWN: TokenSources = { palette, semantic, radius, typography };

describe('renderTokensCss', () => {
  const css = renderTokensCss();

  it('contains a :root and a .dark block', () => {
    expect(css).toMatch(/:root\s*\{/);
    expect(css).toMatch(/\.dark\s*\{/);
  });

  it('emits the brand palette variables under :root', () => {
    expect(css).toMatch(/--wb-bg:\s*#FAF9F6;/);
    expect(css).toMatch(/--wb-wash:\s*#F1EEE8;/);
    expect(css).toMatch(/--wb-syrup:\s*#B8651A;/);
    expect(css).toMatch(/--wb-butter:\s*#F4C95D;/);
  });

  it('emits the semantic variables expected by the @theme block', () => {
    expect(css).toMatch(/--background:\s*oklch\(1 0 0\);/);
    expect(css).toMatch(/--primary:\s*#9E5614;/);
    expect(css).toMatch(/--primary-hover:\s*#8A4A12;/);
    expect(css).toMatch(/--input-border:\s*oklch\(0\.64 /);
    expect(css).toMatch(/--ring:\s*#B8651A;/);
    expect(css).toMatch(/--link:\s*#1967D2;/);
  });

  it('emits dark-mode overrides', () => {
    expect(css).toMatch(/\.dark\s*\{[^}]*--background:\s*oklch\(0\.141/s);
    expect(css).toMatch(/\.dark\s*\{[^}]*--wb-bg:\s*#161615;/s);
    expect(css).toMatch(/\.dark\s*\{[^}]*--wb-syrup-deep:\s*#E08A3A;/s);
  });

  it('emits the new sidebar variables in :root and .dark', () => {
    for (const name of ['--sidebar-hover', '--sidebar-muted-foreground', '--sidebar-mark']) {
      expect(css.match(new RegExp(`^  ${name}:`, 'gm'))?.length).toBeGreaterThanOrEqual(2);
    }
    expect(css).toMatch(/:root\s*\{[^}]*--sidebar-mark:\s*#B8651A;/s);
    expect(css).toMatch(/\.dark\s*\{[^}]*--sidebar-mark:\s*#E08A3A;/s);
  });

  it('emits a light and a dark block for every non-Maple color theme', () => {
    for (const t of colorThemes) {
      const light = css.match(
        new RegExp(`^\\[data-color-theme="${t.id}"\\] \\{([^}]*)\\}`, 'm'),
      );
      const dark = css.match(
        new RegExp(`^\\.dark\\[data-color-theme="${t.id}"\\] \\{([^}]*)\\}`, 'm'),
      );
      if (t.id === 'maple') {
        expect(light).toBeNull();
        expect(dark).toBeNull();
        continue;
      }
      expect(light?.[1]).toContain(`--sidebar: ${t.light.sidebar};`);
      expect(dark?.[1]).toContain(`--sidebar: ${t.dark.sidebar};`);
      // All eleven sidebar variables, nothing else.
      expect(light?.[1].match(/^  --/gm)?.length).toBe(11);
      expect(dark?.[1].match(/^  --/gm)?.length).toBe(11);
    }
    // Theme blocks follow `.dark`, so equal-specificity `:root` loses to them.
    expect(css.indexOf('[data-color-theme=')).toBeGreaterThan(css.indexOf('.dark {'));
  });

  it('preserves the terminal palette as a constant across both modes', () => {
    // Same value emitted in :root only (no dark override needed).
    const matches = css.match(/--wb-terminal-bg:\s*#161615;/g);
    expect(matches?.length).toBe(1);
  });

  /**
   * The emitted stylesheet in full.
   *
   * `dist/tokens.css` is gitignored and generated, so nothing else in the repo
   * makes a token change VISIBLE in a diff — yet this output is the source of
   * every colour, radius and font in the frontend, sheets, docs and slides. The
   * snapshot is the review surface: an unintended change to the emitter or to
   * any of the four token modules shows up here instead of shipping silently.
   */
  it('renders the whole stylesheet identically', () => {
    expect(css).toMatchSnapshot();
  });
});

/**
 * `renderTokensCssFrom()` renders the same stylesheet from PATCHED sources
 * without writing them to disk. These cover that seam.
 */
describe('renderTokensCssFrom', () => {
  it('is byte-identical to renderTokensCss() when given the module\'s own sources', () => {
    // The whole point of keeping `renderTokensCss()` as a wrapper: the CLI path
    // and every existing caller must be unaffected by the parameterization.
    expect(renderTokensCssFrom(OWN)).toBe(renderTokensCss());
  });

  it('substitutes a patched palette without disturbing anything else', () => {
    const patched = renderTokensCssFrom({
      ...OWN,
      palette: { ...palette, syrup: '#0000FF' },
    });

    expect(patched).toMatch(/--wb-syrup:\s*#0000FF;/);
    expect(patched).toMatch(/--wb-butter:\s*#F4C95D;/);

    // Same shape, and every line that moved carries the new value.
    const before = renderTokensCss().split('\n');
    const after = patched.split('\n');
    expect(after.length).toBe(before.length);
    const changed = after.filter((l, i) => l !== before[i]);
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.every((l) => l.includes('#0000FF'))).toBe(true);
  });

  /**
   * `semantic.ts` binds `ring: palette.syrup` at MODULE EVALUATION, so any
   * `semantic` map handed to this function already carries a RESOLVED colour.
   * Object substitution therefore cannot move a semantic role — only
   * re-evaluating `semantic.ts` against a patched `palette.ts` can. A caller
   * that wants a palette edit to reach semantic roles has to patch both.
   */
  it('does NOT re-resolve semantic roles from a patched palette object', () => {
    const patched = renderTokensCssFrom({
      ...OWN,
      palette: { ...palette, syrup: '#0000FF' },
    });
    // `ring` binds `palette.syrup` the same way `primary` once did.
    expect(patched).toMatch(/--ring:\s*#B8651A;/);
  });

  it('moves a semantic role when the semantic map itself is patched', () => {
    const patched = renderTokensCssFrom({
      ...OWN,
      semantic: { ...semantic, light: { ...semantic.light, primary: '#0000FF' } },
    });
    expect(patched).toMatch(/--primary:\s*#0000FF;/);
  });

  it('leaves dark mode alone when a light-only token is patched', () => {
    // `syrupBright`, not `syrup`, is what dark mode reads.
    const patched = renderTokensCssFrom({
      ...OWN,
      palette: { ...palette, syrup: '#0000FF' },
    });
    const darkBlock = patched.slice(patched.indexOf('.dark'));
    expect(darkBlock).not.toMatch(/#0000FF/);
  });
});

describe('tokenBlocks', () => {
  it('emits root-only tokens in the light block and never in dark', () => {
    // `format()` writes `:root` from `light` and `.dark` from `dark`, so a
    // root-only token leaking into `dark` would emit a redundant override.
    const { light, dark } = tokenBlocks(OWN);
    const names = (b: Array<[string, string]>) => b.map(([n]) => n);

    for (const rootOnly of ['--radius', '--font-body', '--wb-terminal-bg']) {
      expect(names(light)).toContain(rootOnly);
      expect(names(dark)).not.toContain(rootOnly);
    }
  });

  it('emits each variable at most once per block', () => {
    // The blocks are concatenated (root-only + palette + semantic); a duplicate
    // name would make the emitted order decide the winner silently.
    for (const block of Object.values(tokenBlocks(OWN))) {
      const names = block.map(([n]) => n);
      expect(new Set(names).size).toBe(names.length);
    }
  });
});
