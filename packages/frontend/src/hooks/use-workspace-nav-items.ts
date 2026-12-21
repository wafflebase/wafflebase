import { useMemo } from "react";
import {
  IconChartBar,
  IconFolder,
  IconLayoutGrid,
  IconMessages,
  IconSettings,
  IconTrash,
} from "@tabler/icons-react";
import type { NavItem } from "@/types/nav-items";
import { useWorkspaceChatEnabled } from "./use-workspace-chat-enabled";
import { navMessages } from "./messages";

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
 *
 * Analytics shows in every workspace: its Realtime, Content and Sharing
 * tabs read Postgres, so only the Overview tab needs a warehouse and it
 * says so itself (docs/design/workspace-analytics-tabs.md).
 */
export function useWorkspaceNavItems(workspaceSlug?: string): NavItems {
  const chatEnabled = useWorkspaceChatEnabled(workspaceSlug);
  return useMemo(() => {
    const t = navMessages();
    if (!workspaceSlug) {
      return {
        main: [
          { title: t.documents, url: "/documents", icon: IconFolder },
          { title: t.settings, url: "/settings", icon: IconSettings },
        ],
        secondary: [],
      };
    }

    // Chat first when the workspace has it on: it is then the workspace's
    // front door. Chat is opt-in, so most workspaces start at Documents.
    // Documents is the list itself (`workspaceDocumentsPath`, which
    // `hooks/` may not import), not the bare `/w/:ws` home that forwards to
    // one or the other. See docs/design/chat-first-workspace.md.
    const at = (section: string) => `/w/${workspaceSlug}/${section}`;
    return {
      main: [
        ...(chatEnabled
          ? [{ title: t.chat, url: at("chat"), icon: IconMessages }]
          : []),
        { title: t.documents, url: at("documents"), icon: IconFolder },
        { title: t.templates, url: at("templates"), icon: IconLayoutGrid },
        { title: t.analytics, url: at("analytics"), icon: IconChartBar },
        { title: t.trash, url: at("trash"), icon: IconTrash },
        { title: t.settings, url: at("settings"), icon: IconSettings },
      ],
      secondary: [],
    };
  }, [workspaceSlug, chatEnabled]);
}
