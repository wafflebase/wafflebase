import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { SiteHeader } from "@/components/site-header";
import {
  Outlet,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { fetchWorkspaces, type Workspace } from "@/api/workspaces";
import { useEffect, useRef } from "react";
import { useScrollRestoration } from "@/hooks/use-scroll-restoration";
import { useWorkspaceNavItems } from "@/hooks/use-workspace-nav-items";
import { BackActionHost } from "@/components/back-action";
import { MobileTabBar } from "@/components/mobile-tab-bar";
import { routeTitle } from "@/app/route-titles";
import { UploadPanel } from "@/app/documents/upload-panel";
import { setPageTitle } from "@/lib/page-title";
import { workspaceHomePath } from "@/app/workspaces/workspace-paths";
import { QuickSwitcherProvider } from "@/components/quick-switcher/quick-switcher-provider";
import { ShellShortcutsProvider } from "@/components/shell-shortcuts/shell-shortcuts-provider";

/**
 * Renders the root app layout and providers.
 */
export default function Layout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const [searchParams] = useSearchParams();
  const scroller = useRef<HTMLDivElement>(null);
  useScrollRestoration(scroller);

  const { data: workspaces = [] } = useQuery<Workspace[]>({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
  });

  const currentWorkspace = workspaces.find(
    (w) => w.slug === workspaceId || w.id === workspaceId,
  );
  const workspaceSlug =
    currentWorkspace?.slug || workspaceId || workspaces[0]?.slug;

  const items = useWorkspaceNavItems(workspaceSlug);

  const { title, pageOwnsTab, mobileOwnsHeader } = routeTitle(
    location.pathname,
  );

  useEffect(() => {
    if (pageOwnsTab) return;
    setPageTitle(title ? `${title} — Wafflebase` : "Wafflebase");
  }, [title, pageOwnsTab]);

  // Clean up stale pointer-events style on body when Layout unmounts.
  // Radix UI Sheet (mobile sidebar) sets pointer-events: none on <body>
  // while open. If Layout unmounts during the Sheet close animation
  // (e.g. navigating to /:id which is outside Layout), the cleanup
  // callback never fires and clicks stay blocked permanently.
  useEffect(() => {
    return () => {
      document.body.style.removeProperty("pointer-events");
    };
  }, []);

  const handleWorkspaceChange = (slug: string) => {
    navigate(workspaceHomePath(slug));
  };

  // Mod+K and the sidebar's Search row exist only inside a workspace: the
  // layout routes without one (/documents, /settings, /admin/*) get
  // neither, nor does a workspace that has not resolved. The provider stays
  // mounted either way, so the shell under it never remounts when the
  // workspaces load.
  const switcherWorkspace =
    workspaceId && currentWorkspace ? currentWorkspace.id : undefined;

  // The shell binds Mod+B to the sidebar (editor routes, outside this
  // layout, keep it for Bold) and Mod+/ to its shortcut sheet. Both
  // providers sit inside the sidebar's so the switcher's commands can
  // toggle it and open the sheet.
  return (
    <SidebarProvider keyboardShortcut>
      <ShellShortcutsProvider quickSwitcher={!!switcherWorkspace}>
        <QuickSwitcherProvider
          workspaceId={switcherWorkspace}
          workspaceRef={workspaceId}
          chatEnabled={!!currentWorkspace?.chatEnabled}
        >
          <AppSidebar
            variant="inset"
            items={items}
            workspaces={workspaces}
            currentWorkspace={currentWorkspace}
            onWorkspaceChange={handleWorkspaceChange}
          />
          <SidebarInset>
            {mobileOwnsHeader ? (
              // CSS rather than `useIsMobile`, which reads false on the first
              // render and would flash a header the phone then drops.
              <>
                <div className="contents max-md:hidden">
                  <SiteHeader title={title} />
                </div>
                {/* Where its Back goes from a deep link, for the edge
                    swipe: a thread to its channel, a channel to the list. */}
                <BackActionHost
                  fallback={
                    searchParams.has("thread")
                      ? location.pathname
                      : location.pathname.replace(/\/[^/]+\/?$/, "")
                  }
                />
              </>
            ) : (
              <SiteHeader title={title} />
            )}
            <div
              ref={scroller}
              data-app-scroller
              className="flex flex-1 flex-col min-h-0 overflow-y-auto"
            >
              <Outlet />
            </div>
            {/* Not where a phone page owns its header: an open channel is a
                level down, and its composer keeps the bottom edge. */}
            {!mobileOwnsHeader && (
              <MobileTabBar
                workspaceSlug={workspaceSlug}
                workspace={workspaces.find((w) => w.slug === workspaceSlug)}
              />
            )}
          </SidebarInset>
          {/* The upload queue is an app-scoped module singleton, so its panel
              belongs to the shell, not to any one page. Rendered here it
              survives navigation between Documents / Chat / Analytics /
              Settings, so a background import (a Miro board can run for a
              minute) stays visible while the user works elsewhere — the
              whole point of moving that work off the modal.

              Deliberately NOT at the router root: the editor routes
              (/b/:id and friends) sit outside this Layout, and the board's
              minimap already owns the bottom-right corner this panel would
              land on. */}
          <UploadPanel />
        </QuickSwitcherProvider>
      </ShellShortcutsProvider>
    </SidebarProvider>
  );
}
