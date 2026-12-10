import { useState, type CSSProperties } from "react";

import { cn } from "@/lib/utils";

import { POCKET, WAFFLE_POCKETS, pourPhase } from "./waffle-mark";

type WaffleLogoProps = {
  size?: number;
  className?: string;
  /**
   * `"pour"` runs the loading loop: the five rows of pockets light top to
   * bottom, syrup filling the waffle. Indeterminate loads only.
   */
  motion?: "pour";
  /**
   * Determinate fill, 0–1: the pockets fill one by one in reading order
   * (top row first, then left to right), the next one brightening as its
   * share arrives. Takes precedence over `motion`.
   */
  progress?: number;
};

// The mark is "Facet": a waffle's 3×3 grid of pockets turned 45°, drawn in
// one color. It reads `--wb-syrup`, which steps up to bright syrup in dark
// mode — a one-color mark keeps its shape and only lifts its value, so the
// theme flip is safe here. `public/icon.svg`, the boot splash in
// `index.html` and the docs-site `public/logo.svg` draw the same geometry;
// keep them in step (`tests/index-html-splash.test.ts` pins the splash).

/** A pocket's opacity when it has not filled yet — the pour's low point. */
const UNFILLED = 0.2;

export function WaffleLogo({
  size = 28,
  className,
  motion,
  progress,
}: WaffleLogoProps) {
  const pouring = motion === "pour" && progress === undefined;
  // Read once at mount: the phase is where this mark joins the wave.
  const [phase] = useState(pourPhase);
  const filled = progress === undefined ? null : clamp01(progress) * WAFFLE_POCKETS.length;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="var(--wb-syrup)"
      aria-hidden="true"
      className={cn(pouring && "waffle-pour", className) || undefined}
      style={pouring ? ({ "--waffle-phase": phase } as CSSProperties) : undefined}
    >
      {WAFFLE_POCKETS.map((p) => (
        <rect
          key={p.order}
          className={pouring ? "waffle-pocket" : undefined}
          x={p.cx - POCKET / 2}
          y={p.cy - POCKET / 2}
          width={POCKET}
          height={POCKET}
          rx="1"
          transform={`rotate(45 ${p.cx} ${p.cy})`}
          style={
            pouring
              ? ({ "--waffle-row": p.row } as CSSProperties)
              : filled !== null
                ? {
                    opacity:
                      UNFILLED + (1 - UNFILLED) * clamp01(filled - p.order),
                    transition: "opacity 150ms linear",
                  }
                : undefined
          }
        />
      ))}
    </svg>
  );
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}
