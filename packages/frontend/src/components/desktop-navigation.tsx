import {
  useContext,
  useEffect,
  useLayoutEffect,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { IconArrowLeft, IconArrowRight } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { HEADER_CONTROL_SIZE } from "@/components/header-placement";
import { GuardRegistryContext } from "@/components/navigation-guard/use-navigation-guard";
import { isDesktopAppShell } from "@/lib/desktop-shell";
import { shellMessages } from "@/components/shell.messages";
import {
  NOWHERE,
  getHistoryAvailability,
  handleHistoryMouseButton,
  navigationApi,
  publishHistoryAvailability,
  readFurthestIndex,
  routerIndex,
  subscribeHistoryAvailability,
  writeFurthestIndex,
} from "@/lib/desktop-history";

/**
 * Back and Forward for the desktop app, whose window has no toolbar
 * (docs/design/desktop-app.md).
 * Mounted once, inside the router: keeps track of where the header's
 * buttons can go, and turns a mouse's side buttons into the same two moves.
 * Renders nothing, and does nothing outside the desktop app: a browser has
 * its own buttons, and the iOS app its own UI.
 */
export function DesktopNavigation() {
  return isDesktopAppShell() ? <DesktopNavigationTracker /> : null;
}

function DesktopNavigationTracker() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const { traverse } = useContext(GuardRegistryContext);

  // A layout effect, so the buttons never paint a state one route stale.
  useLayoutEffect(() => {
    const nav = navigationApi();
    if (nav) {
      publishHistoryAvailability({
        canGoBack: nav.canGoBack,
        canGoForward: nav.canGoForward,
      });
      return;
    }
    // The furthest entry the fallback knows of. A push drops everything after
    // the new entry, so it resets to it; going back and forth, or reloading,
    // only extends it.
    const index = routerIndex();
    const furthest =
      navigationType === "PUSH"
        ? index
        : Math.max(readFurthestIndex(), index);
    writeFurthestIndex(furthest);
    publishHistoryAvailability({
      canGoBack: index > 0,
      canGoForward: index < furthest,
    });
  }, [location.key, navigationType]);

  // The Navigation API also sees entries the router did not make (a hash
  // change), so it is listened to directly where there is one.
  useEffect(() => {
    const nav = navigationApi();
    if (!nav) return;
    const update = () =>
      publishHistoryAvailability({
        canGoBack: nav.canGoBack,
        canGoForward: nav.canGoForward,
      });
    nav.addEventListener("currententrychange", update);
    return () => nav.removeEventListener("currententrychange", update);
  }, []);

  useEffect(() => {
    const onMouseUp = (event: MouseEvent) =>
      handleHistoryMouseButton(event, traverse);
    window.addEventListener("mouseup", onMouseUp);
    return () => window.removeEventListener("mouseup", onMouseUp);
  }, [traverse]);

  return null;
}

/**
 * The header's Back and Forward, left of the title. `SiteHeader` renders it
 * only in the desktop app on a wide viewport; each is disabled while there is
 * nowhere to go that way.
 */
export function DesktopHistoryButtons() {
  const { canGoBack, canGoForward } = useSyncExternalStore(
    subscribeHistoryAvailability,
    getHistoryAvailability,
    () => NOWHERE,
  );
  // Through the navigation guard, so an editor with unsent edits asks first.
  const { traverse } = useContext(GuardRegistryContext);
  const t = shellMessages();
  return (
    <div className="flex shrink-0 items-center">
      <HistoryButton
        label={t.common.back}
        disabled={!canGoBack}
        onClick={() => traverse(-1)}
      >
        <IconArrowLeft size={16} />
      </HistoryButton>
      <HistoryButton
        label={t.common.forward}
        disabled={!canGoForward}
        onClick={() => traverse(1)}
      >
        <IconArrowRight size={16} />
      </HistoryButton>
    </div>
  );
}

function HistoryButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={`${HEADER_CONTROL_SIZE} cursor-pointer`}
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
