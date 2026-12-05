import { useContext } from "react";
import { useNavigate } from "react-router-dom";
import { IconChevronLeft } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { HEADER_CONTROL_SIZE } from "@/components/header-placement";
import { GuardRegistryContext } from "@/components/navigation-guard/use-navigation-guard";
import { routerIndex } from "@/lib/desktop-history";

/**
 * A phone's way out of a document, in place of the sidebar trigger
 * (`SiteHeader`'s `backTo`). It retraces the in-app history when there is an
 * entry behind this one, so a document opened from Chat or search returns
 * there. A deep link (a shared link, a notification, a cold start) has none —
 * going back through the browser would leave the app — so it goes up to
 * `fallback` instead.
 *
 * Both moves go through the navigation guard, so unsent edits ask first.
 * That is why the fallback is a push and not a replace: the guard holds back
 * pushes only (`NavigationGuardProvider`), a replace being a URL fix-up.
 * `fallback` is `null` while the destination is still being resolved; a deep
 * link's Back stays inert until then rather than guessing a list.
 */
export function MobileBackButton({ fallback }: { fallback: string | null }) {
  const navigate = useNavigate();
  const { traverse } = useContext(GuardRegistryContext);
  // Read at render, not only at click: the disabled state depends on it.
  // The header re-renders on every navigation, which is when it changes.
  const hasHistory = routerIndex() > 0;

  return (
    <Button
      variant="ghost"
      size="icon"
      className={`-ml-2 shrink-0 ${HEADER_CONTROL_SIZE}`}
      aria-label="Back"
      disabled={!hasHistory && !fallback}
      onClick={() => {
        if (routerIndex() > 0) traverse(-1);
        else if (fallback) navigate(fallback);
      }}
    >
      <IconChevronLeft className="size-5" />
    </Button>
  );
}
