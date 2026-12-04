import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  WAFFLE_POCKETS,
  WAFFLE_POUR_PERIOD_MS,
} from "@/components/waffle-mark";

/**
 * The boot splash in index.html paints before any module loads, so it
 * cannot render `WaffleLogo` and carries a hand-written copy of the mark
 * and of the pour's timing. The in-app `Loader` takes over from it in the
 * same spot; a drifted pocket or period would show as a jump at hand-off.
 */
describe("index.html boot splash", () => {
  const html = readFileSync(resolve(__dirname, "../index.html"), "utf-8");

  it("draws the same pockets as WaffleLogo, with the same rows", () => {
    const splash = html.slice(html.indexOf('class="boot-splash"'));
    const rects = [
      ...splash.matchAll(
        /<rect x="([\d.]+)" y="([\d.]+)"[^>]*rotate\(45 ([\d.]+) ([\d.]+)\)"[^>]*--waffle-row: (\d)/g,
      ),
    ].map(([, x, y, cx, cy, row]) => ({
      x: Number(x),
      y: Number(y),
      cx: Number(cx),
      cy: Number(cy),
      row: Number(row),
    }));

    expect(rects).toHaveLength(WAFFLE_POCKETS.length);
    WAFFLE_POCKETS.forEach((p, i) => {
      expect(rects[i].cx).toBeCloseTo(p.cx, 2);
      expect(rects[i].cy).toBeCloseTo(p.cy, 2);
      expect(rects[i].x).toBeCloseTo(p.cx - 2.8, 2);
      expect(rects[i].y).toBeCloseTo(p.cy - 2.8, 2);
      expect(rects[i].row).toBe(p.row);
    });
  });

  it("runs the pour on WaffleLogo's period, and phases by it", () => {
    expect(html).toContain(
      `animation: waffle-pour ${WAFFLE_POUR_PERIOD_MS}ms ease-in-out infinite;`,
    );
    expect(html).toContain(`performance.now() % ${WAFFLE_POUR_PERIOD_MS}`);
  });
});
