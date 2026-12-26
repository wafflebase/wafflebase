import { useCallback, useContext, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { GuardRegistryContext } from "@/components/navigation-guard/use-navigation-guard";
import { routerIndex } from "@/lib/desktop-history";

/** What Back does now, or `null` while there is nowhere to go. */
type BackAction = (() => void) | null;

/**
 * The screens that named a way back, innermost last. A module store, so the
 * edge swipe (`EdgeSwipeBack`), mounted above the routes, does what the Back
 * button of the screen under it would.
 */
const screens: Array<() => BackAction> = [];

/**
 * `undefined` when no screen named one: the caller decides, which for the
 * swipe is the plain in-app history.
 */
export function screenBackAction(): BackAction | undefined {
  return screens.at(-1)?.();
}

/**
 * Back for a screen, as a getter: it retraces the in-app history when there
 * is an entry behind this one, and otherwise goes up to `fallback` (see
 * `MobileBackButton` for the rules). Registers it for the edge swipe.
 */
export function useBackAction(
  fallback: string | null,
  mode: "history" | "up" = "history",
): () => BackAction {
  const navigate = useNavigate();
  const { traverse } = useContext(GuardRegistryContext);
  const getAction = useCallback((): BackAction => {
    if (mode === "history" && routerIndex() > 0) return () => traverse(-1);
    return fallback ? () => navigate(fallback) : null;
  }, [fallback, mode, navigate, traverse]);

  // A ref, so a changed fallback never moves the screen in the stack.
  const latest = useRef(getAction);
  useEffect(() => {
    latest.current = getAction;
  }, [getAction]);
  useEffect(() => {
    const get = () => latest.current();
    screens.push(get);
    return () => {
      screens.splice(screens.indexOf(get), 1);
    };
  }, []);

  return getAction;
}

/** Names a screen's way back where no Back button is drawn (a tablet). */
export function BackActionHost({
  fallback,
  mode,
}: {
  fallback: string | null;
  mode?: "history" | "up";
}) {
  useBackAction(fallback, mode);
  return null;
}
