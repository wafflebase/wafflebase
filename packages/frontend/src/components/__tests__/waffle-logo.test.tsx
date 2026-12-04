import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { WaffleLogo } from '../waffle-logo';
import { WAFFLE_POCKETS, WAFFLE_POUR_PERIOD_MS } from '../waffle-mark';

function pockets(container: HTMLElement) {
  return [...container.querySelectorAll('rect')];
}

describe('WAFFLE_POCKETS', () => {
  // The pour lights one row at a time, so the rows must be the mark's
  // horizontal bands: 1, 2, 3, 2, 1 pockets from the top tip down.
  it('groups the nine pockets into five rows from the top tip', () => {
    const sizes = [0, 1, 2, 3, 4].map(
      (row) => WAFFLE_POCKETS.filter((p) => p.row === row).length,
    );
    expect(sizes).toEqual([1, 2, 3, 2, 1]);
    for (const row of [0, 1, 2, 3, 4]) {
      const ys = WAFFLE_POCKETS.filter((p) => p.row === row).map((p) => p.cy);
      for (const y of ys) expect(y).toBeCloseTo(ys[0], 6);
    }
  });

  it('numbers pockets in reading order: by row, then left to right', () => {
    const byOrder = [...WAFFLE_POCKETS].sort((a, b) => a.order - b.order);
    expect(byOrder.map((p) => p.order)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    for (let k = 1; k < byOrder.length; k++) {
      const prev = byOrder[k - 1];
      const cur = byOrder[k];
      expect(
        cur.row > prev.row || (cur.row === prev.row && cur.cx > prev.cx),
      ).toBe(true);
    }
  });
});

describe('WaffleLogo', () => {
  afterEach(() => vi.restoreAllMocks());

  it('draws a still mark by default', () => {
    const { container } = render(<WaffleLogo />);
    const svg = container.querySelector('svg')!;
    expect(svg.classList.contains('waffle-pour')).toBe(false);
    expect(pockets(container)).toHaveLength(9);
    for (const rect of pockets(container)) {
      expect(rect.getAttribute('style')).toBeNull();
    }
  });

  it('keeps a caller class alongside the pour class', () => {
    const { container } = render(
      <WaffleLogo motion="pour" className="fill-sidebar-mark" />,
    );
    const svg = container.querySelector('svg')!;
    expect(svg.classList.contains('waffle-pour')).toBe(true);
    expect(svg.classList.contains('fill-sidebar-mark')).toBe(true);
  });

  it('tags each pocket with its row for the staggered pour', () => {
    const { container } = render(<WaffleLogo motion="pour" />);
    const rows = pockets(container).map((r) =>
      r.style.getPropertyValue('--waffle-row'),
    );
    expect(rows).toEqual(WAFFLE_POCKETS.map((p) => String(p.row)));
  });

  // A loader mounted mid-cycle must join the wave where it is, not restart
  // it: 2000ms into the document is 400ms into a 1600ms cycle.
  it('joins the document-clock wave at mount', () => {
    vi.spyOn(performance, 'now').mockReturnValue(WAFFLE_POUR_PERIOD_MS + 400);
    const { container } = render(<WaffleLogo motion="pour" />);
    const svg = container.querySelector('svg')!;
    expect(svg.style.getPropertyValue('--waffle-phase')).toBe('-400ms');
  });

  describe('with progress', () => {
    function opacities(progress: number) {
      const { container } = render(
        <WaffleLogo motion="pour" progress={progress} />,
      );
      expect(
        container.querySelector('svg')!.classList.contains('waffle-pour'),
      ).toBe(false);
      // Indexed by reading order, so the assertions read top to bottom.
      const out: number[] = [];
      pockets(container).forEach((rect, i) => {
        out[WAFFLE_POCKETS[i].order] = Number(rect.style.opacity);
      });
      return out;
    }

    it('starts with every pocket unfilled', () => {
      expect(opacities(0)).toEqual(Array(9).fill(0.2));
    });

    it('fills whole pockets in reading order and the next one partly', () => {
      // 0.5 × 9 = 4.5: four full, the fifth half way, the rest unfilled.
      const o = opacities(0.5);
      expect(o.slice(0, 4)).toEqual([1, 1, 1, 1]);
      expect(o[4]).toBeCloseTo(0.6, 6);
      expect(o.slice(5)).toEqual([0.2, 0.2, 0.2, 0.2]);
    });

    it('ends with every pocket filled, and clamps past the ends', () => {
      expect(opacities(1)).toEqual(Array(9).fill(1));
      expect(opacities(1.5)).toEqual(Array(9).fill(1));
      expect(opacities(-1)).toEqual(Array(9).fill(0.2));
    });
  });
});
