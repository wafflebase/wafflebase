import { describe, expect, it } from 'vitest';
import { palette } from '../../src/tokens/palette';

describe('palette', () => {
  it('exposes Butter & Maple core colors', () => {
    expect(palette.syrup).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(palette.butter).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(palette.berry).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(palette.leaf).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });

  it('exposes neutral surfaces for both light and dark', () => {
    expect(palette.neutrals.light.bg).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(palette.neutrals.light.ink).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(palette.neutrals.dark.bg).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(palette.neutrals.dark.ink).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });

  it('exposes RGB tuples for alpha composition', () => {
    expect(palette.butterRgb).toMatch(/^\d+,\s*\d+,\s*\d+$/);
    expect(palette.syrupRgb).toMatch(/^\d+,\s*\d+,\s*\d+$/);
  });

  it('locks the terminal syntax hues to the bright brand stops', () => {
    expect(palette.terminal.keyword).toBe(palette.berryBright);
    expect(palette.terminal.flag).toBe(palette.leafBright);
  });

  it('keeps the board stamp discs on brand and chart hues, never purple', () => {
    for (const hex of Object.values(palette.stamps)) {
      expect(hex).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
    expect(palette.stamps.check).toBe(palette.leaf);
    expect(palette.stamps.cross).toBe(palette.berry);
    expect(Object.values(palette.stamps)).not.toContain('#8B5CF6');
  });
});
