// Geometry and timing of the Facet mark, shared by `WaffleLogo`
// (waffle-logo.tsx) and the tests that pin index.html's boot splash to it.
export const POCKET = 5.6;
const GAP = 1.4;

export type WafflePocket = {
  cx: number;
  cy: number;
  /** 0–4 from the top tip; rows hold 1, 2, 3, 2, 1 pockets. */
  row: number;
  /** 0–8 in reading order: by row, then left to right. */
  order: number;
};

function pocketsOf(): WafflePocket[] {
  const pockets: Omit<WafflePocket, "order">[] = [];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      // Step along the two diagonals from the centre (16, 16).
      const u = (i - 1) * (POCKET + GAP);
      const v = (j - 1) * (POCKET + GAP);
      pockets.push({
        cx: 16 + (u - v) / Math.SQRT2,
        cy: 16 + (u + v) / Math.SQRT2,
        row: i + j,
      });
    }
  }
  const reading = [...pockets].sort((a, b) => a.row - b.row || a.cx - b.cx);
  return pockets.map((p) => ({ ...p, order: reading.indexOf(p) }));
}

export const WAFFLE_POCKETS: readonly WafflePocket[] = pocketsOf();

/**
 * One cycle of the pour loop. The keyframes live in `index.html`, not in
 * `index.css`, because the boot splash has to animate before any stylesheet
 * loads and the in-app loader must be the same animation to take over from
 * it without a seam.
 */
export const WAFFLE_POUR_PERIOD_MS = 1600;

/**
 * Where in the cycle a pour starting now must begin so it lines up with
 * every other pour on the page. Each loading step (route Suspense, the
 * route's own query, the editor's attach) mounts a fresh `Loader`; started
 * from zero each time the wave would jump back to the top row on every
 * hand-off. Offsetting by the document clock puts them all on one wave.
 */
export function pourPhase(): string {
  return `${-Math.round(performance.now() % WAFFLE_POUR_PERIOD_MS)}ms`;
}
