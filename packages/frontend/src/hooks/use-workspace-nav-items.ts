import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  IconChartBar,
  IconFolder,
  IconLayoutGrid,
  IconMessages,
  IconSettings,
  IconTrash,
  IconUser,
} from "@tabler/icons-react";
import { fetchAnalyticsEnabled } from "@/api/workspaces";
import type { NavItem } from "@/types/nav-items";

export interface NavItems {
  main: Array<NavItem>;
  secondary: Array<NavItem>;
}

/**
 * The app sidebar's workspace navigation, as one list.
 *
 * The editor routes (`/s/:id`, `/d/:id`, …) sit outside `app/Layout.tsx`, so
 * each mounts its own `AppSidebar`. They used to build this list inline, which
 * is how Templates and Analytics ended up visible on the workspace routes and
 * nowhere else. Everything that renders `AppSidebar` reads it from here now.
 *
 * `workspaceSlug` is undefined until the current workspace resolves (an editor
 * learns it from the document it just fetched). That fallback keeps the
 * workspace-less `/documents` · `/settings` routes, and omits
 * Chat, Templates and Analytics because they exist only under
 * `/w/:workspaceId`.
 */
export function useWorkspaceNavItems(workspaceSlug?: string): NavItems {
  // Hide the Analytics entry when the deployment has no analytics warehouse
  // configured (StarRocks unset). Shared by react-query key across every
  // shell, so mounting an editor costs no extra request.
  const { data: analyticsEnabled = false } = useQuery({
    queryKey: ["analytics", "enabled"],
    queryFn: fetchAnalyticsEnabled,
    staleTime: 5 * 60 * 1000,
  });

  return useMemo(() => {
    if (!workspaceSlug) {
      return {
        main: [
          { title: "Documents", url: "/documents", icon: IconFolder },
          { title: "Settings", url: "/settings", icon: IconSettings },
        ],
        secondary: [],
      };
    }

    // Chat first: it is the workspace's front door. Documents is the list
    // itself (`workspaceDocumentsPath`, which `hooks/` may not import), not
    // the bare `/w/:ws` home that forwards to one or the other.
    // See docs/design/chat-first-workspace.md.
    const at = (section: string) => `/w/${workspaceSlug}/${section}`;
    return {
      main: [
        { title: "Chat", url: at("chat"), icon: IconMessages },
        { title: "Documents", url: at("documents"), icon: IconFolder },
        // Right under Documents: it answers a question about them ("which
        // doc is everyone in?"), and its badge is only meaningful beside the
        // list it is a cross-section of. See issue #1220. `IconUser` rather
        // than the group glyph: that one is chat's, and a sidebar importer
        // would split it into a chunk of its own.
        { title: "Active now", url: at("active"), icon: IconUser },
        { title: "Templates", url: at("templates"), icon: IconLayoutGrid },
        ...(analyticsEnabled
          ? [
              {
                title: "Analytics",
                url: at("analytics"),
                icon: IconChartBar,
              },
            ]
          : []),
        { title: "Trash", url: at("trash"), icon: IconTrash },
        { title: "Settings", url: at("settings"), icon: IconSettings },
      ],
      secondary: [],
    };
  }, [workspaceSlug, analyticsEnabled]);
}
