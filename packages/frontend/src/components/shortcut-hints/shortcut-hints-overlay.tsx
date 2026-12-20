import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { formatCombo, isMac, watchModifierHold } from "@wafflebase/core/keymap";

import { useShortcutHintsEnabled } from "@/lib/shortcut-hints-preference";
import { collectHintTargets } from "./collect-hints";
import { Keycap } from "./keycap";
import { shortcutHintsMessages } from "./messages";
import { placeBadges, type PlacedBadge } from "./place-badges";

const HOLD_DELAY_MS = 500;

/**
 * Hold ⌘ (Ctrl elsewhere) for half a second and every visible control
 * that announces a shortcut through `aria-keyshortcuts` gets a keycap
 * badge, plus a chip pointing at the full sheet (Mod+/). Purely visual:
 * `aria-hidden`, no pointer events, no focus change. Mounted once at the
 * root so it works on every surface; off when the user turns it off in
 * the sheet (docs/design/keyboard-shortcuts.md, "Hold-modifier hints").
 */
export function ShortcutHintsOverlay({
  mac = isMac,
  delayMs = HOLD_DELAY_MS,
}: {
  /** Test seam; the platform sniff otherwise. */
  mac?: boolean;
  delayMs?: number;
}) {
  const enabled = useShortcutHintsEnabled();
  const [hints, setHints] = useState<PlacedBadge[] | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const dispose = watchModifierHold(window, {
      delayMs,
      mac,
      onShow: () => {
        setHints(
          placeBadges(collectHintTargets(document, mac), {
            width: window.innerWidth,
            height: window.innerHeight,
          }),
        );
      },
      onHide: () => setHints(null),
    });
    return () => {
      dispose();
      setHints(null);
    };
  }, [enabled, mac, delayMs]);

  // Badges are a snapshot of where things were; once the page moves they
  // would point at the wrong controls.
  useEffect(() => {
    if (!hints) return;
    const hide = () => setHints(null);
    window.addEventListener("scroll", hide, { capture: true, passive: true });
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("scroll", hide, { capture: true });
      window.removeEventListener("resize", hide);
    };
  }, [hints]);

  // A screen with nothing to badge (a file viewer) gets no chip either:
  // it would point at a Mod+/ sheet that surface does not have.
  if (!hints || hints.length === 0) return null;

  return createPortal(
    <div
      aria-hidden="true"
      data-testid="shortcut-hints-overlay"
      className="pointer-events-none fixed inset-0 z-[1000] select-none motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-[120ms]"
    >
      {hints.map((hint, i) => (
        <Keycap
          key={i}
          data-shortcut-hint=""
          className="absolute bg-popover text-popover-foreground shadow-xs"
          style={{ left: hint.left, top: hint.top }}
        >
          {hint.label}
        </Keycap>
      ))}
      <div className="absolute inset-x-0 bottom-[calc(1rem+var(--safe-bottom,0px))] flex justify-center">
        <div className="flex items-center gap-2 rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-xs">
          <Keycap>{formatCombo("Mod+/", mac)}</Keycap>
          <span>{shortcutHintsMessages().allShortcuts}</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
