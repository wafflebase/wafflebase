import { describe, expect, it } from 'vitest';
import { semantic, palette } from '../../src/tokens';
import { compositeOver, contrastRatio } from '../../src/tokens/contrast';

const AA_NORMAL = 4.5;
const AA_LARGE = 3.0;

describe('WCAG AA contrast', () => {
  it.each(['light', 'dark'] as const)(
    'every document-type hue clears 3:1 on background in %s mode',
    (theme) => {
      const m = semantic[theme];
      const typeKeys = Object.keys(m).filter((k) => /^type[A-Z]/.test(k));
      expect(typeKeys).toContain('typeForm');
      for (const key of typeKeys) {
        expect(
          contrastRatio(m[key as keyof typeof m], m.background),
          key,
        ).toBeGreaterThanOrEqual(AA_LARGE);
      }
    },
  );

  it('foreground vs background passes AA in light mode', () => {
    const ratio = contrastRatio(semantic.light.foreground, semantic.light.background);
    expect(ratio).toBeGreaterThanOrEqual(AA_NORMAL);
  });

  it('foreground vs background passes AA in dark mode', () => {
    const ratio = contrastRatio(semantic.dark.foreground, semantic.dark.background);
    expect(ratio).toBeGreaterThanOrEqual(AA_NORMAL);
  });

  /**
   * Every surface primary sits on as text: the app chrome (`background`,
   * `card`, `popover`) and the cream brand page, where the homepage and
   * template gallery set `text-primary` links and the pill CTA.
   */
  const primaryTextSurfaces = {
    light: [
      semantic.light.background,
      semantic.light.card,
      semantic.light.popover,
      palette.neutrals.light.bg,
      palette.neutrals.light.paper,
      palette.brandNeutrals.light.bg,
      palette.brandNeutrals.light.paper,
    ],
    dark: [
      semantic.dark.background,
      semantic.dark.card,
      semantic.dark.popover,
      palette.neutrals.dark.bg,
      palette.neutrals.dark.paper,
      palette.brandNeutrals.dark.bg,
      palette.brandNeutrals.dark.paper,
    ],
  };

  it.each(['light', 'dark'] as const)(
    'primary label on its fill, at rest and on hover, passes AA in %s mode',
    (theme) => {
      const m = semantic[theme];
      expect(contrastRatio(m.primaryForeground, m.primary)).toBeGreaterThanOrEqual(AA_NORMAL);
      expect(contrastRatio(m.primaryForeground, m.primaryHover)).toBeGreaterThanOrEqual(AA_NORMAL);
      expect(
        contrastRatio(m.sidebarPrimaryForeground, m.sidebarPrimary),
      ).toBeGreaterThanOrEqual(AA_NORMAL);
    },
  );

  it.each(['light', 'dark'] as const)(
    'primary hover presses darker than primary in %s mode',
    (theme) => {
      const m = semantic[theme];
      // Darker = lower luminance = more contrast against white.
      expect(contrastRatio(m.primaryHover, '#FFFFFF')).toBeGreaterThan(
        contrastRatio(m.primary, '#FFFFFF'),
      );
    },
  );

  it.each(['light', 'dark'] as const)(
    'primary and link as text pass AA on every %s surface',
    (theme) => {
      for (const surface of primaryTextSurfaces[theme]) {
        expect(
          contrastRatio(semantic[theme].primary, surface),
          `primary on ${surface}`,
        ).toBeGreaterThanOrEqual(AA_NORMAL);
        expect(
          contrastRatio(semantic[theme].link, surface),
          `link on ${surface}`,
        ).toBeGreaterThanOrEqual(AA_NORMAL);
      }
    },
  );

  it.each(['light', 'dark'] as const)(
    'input border clears the 3:1 non-text floor in %s mode',
    (theme) => {
      const m = semantic[theme];
      for (const surface of [m.background, m.popover]) {
        expect(contrastRatio(m.inputBorder, surface)).toBeGreaterThanOrEqual(AA_LARGE);
      }
    },
  );

  it('sidebar foreground vs sidebar background passes AA in both modes', () => {
    expect(
      contrastRatio(semantic.light.sidebarForeground, semantic.light.sidebar),
    ).toBeGreaterThanOrEqual(AA_NORMAL);
    expect(
      contrastRatio(semantic.dark.sidebarForeground, semantic.dark.sidebar),
    ).toBeGreaterThanOrEqual(AA_NORMAL);
  });

  it('butter chip text remains legible on butter background', () => {
    // butter is used as a header/chip background; dark ink sits on top of it.
    // light.ink is the warm dark brown used in light mode (#2A1E12).
    const ratio = contrastRatio(palette.neutrals.light.ink, palette.butter);
    expect(ratio).toBeGreaterThanOrEqual(AA_NORMAL);
  });

  it.each(['light', 'dark'] as const)(
    'brand ink, sub and deep-syrup text pass AA on page, paper and wash in %s mode',
    (theme) => {
      const n = palette.brandNeutrals[theme];
      const deep = theme === 'light' ? palette.syrupDeep : palette.syrupBright;
      for (const surface of [n.bg, n.paper, n.wash]) {
        expect(contrastRatio(n.ink, surface)).toBeGreaterThanOrEqual(AA_NORMAL);
        expect(contrastRatio(n.sub, surface)).toBeGreaterThanOrEqual(AA_NORMAL);
        expect(contrastRatio(deep, surface)).toBeGreaterThanOrEqual(AA_NORMAL);
      }
    },
  );

  it.each(['fg', 'keyword', 'flag'] as const)(
    'terminal %s passes AA on the locked terminal background',
    (key) => {
      expect(
        contrastRatio(palette.terminal[key], palette.terminal.bg),
      ).toBeGreaterThanOrEqual(AA_NORMAL);
    },
  );

  it('rejects malformed hex inputs instead of returning NaN', () => {
    expect(() => contrastRatio('#fff', palette.butter)).toThrow(
      /unsupported hex format/,
    );
    expect(() => contrastRatio(palette.butter, 'not-a-color')).toThrow();
  });

  it('composites translucent colors over an opaque background', () => {
    expect(compositeOver('rgba(0, 0, 0, 0.5)', '#FFFFFF')).toBe('#808080');
    expect(compositeOver('rgb(255 0 0 / 0%)', '#00FF00')).toBe('#00FF00');
    expect(compositeOver('oklch(1 0 0 / 20%)', '#000000')).toBe('#333333');
    expect(compositeOver('oklch(1 0 0 / 0.2)', '#000000')).toBe('#333333');
    expect(compositeOver('#123456', '#FFFFFF')).toBe('#123456');
    // The Maple light active item: syrup-deep on the 30% butter wash.
    const wash = compositeOver(semantic.light.selected, semantic.light.background);
    expect(wash).toBe('#FCEFCE');
    expect(contrastRatio(palette.syrupDeep, wash)).toBeCloseTo(5.99, 2);
  });

  it('measures a translucent foreground composited over its background', () => {
    expect(contrastRatio('rgba(0, 0, 0, 0)', '#FFFFFF')).toBeCloseTo(1, 5);
    expect(contrastRatio('rgba(0, 0, 0, 1)', '#FFFFFF')).toBeCloseTo(21, 5);
    // 20% white over black is exactly #333333 (51/255).
    expect(contrastRatio('rgba(255, 255, 255, 0.2)', '#000000')).toBeCloseTo(
      contrastRatio('#333333', '#000000'),
      5,
    );
  });

  it('rejects a translucent background and malformed rgba', () => {
    expect(() => contrastRatio('#000000', 'rgba(0, 0, 0, 0.5)')).toThrow(/translucent/);
    expect(() => compositeOver('#000000', 'oklch(1 0 0 / 10%)')).toThrow(/translucent/);
    expect(() => compositeOver('rgba(0, 0, 0, 2)', '#FFFFFF')).toThrow(/alpha/);
    expect(() => compositeOver('rgba(300, 0, 0, 1)', '#FFFFFF')).toThrow();
    expect(() => compositeOver('rgb(0, 0)', '#FFFFFF')).toThrow();
  });
});
