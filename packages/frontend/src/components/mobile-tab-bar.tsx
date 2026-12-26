import { useLayoutEffect, type ComponentType } from "react";
import { Link, useLocation } from "react-router-dom";
import { IconFolder, IconMenu2, IconMessages, IconSearch } from "@tabler/icons-react";
import type { Workspace } from "@/api/workspaces";
import { chatBadgeCount } from "@/components/chat/chat-cache";
import { useChannels } from "@/components/chat/use-chat";
import { useQuickSwitcher } from "@/components/quick-switcher/use-quick-switcher";
import { useSidebar } from "@/components/ui/sidebar";
import { shellMessages } from "@/components/shell.messages";
import { mobileShellMessages } from "@/components/mobile-shell.messages";
import { navMessages } from "@/hooks/messages";
import { cn } from "@/lib/utils";

/**
 * Px, not rem, like a native tab bar: at the largest text size a bar in rem
 * would take a sixth of the screen from the list above it.
 */
const TAB_BAR_PX = 56;

const TAB_CLASS =
  "focus-ring relative flex h-full min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-md px-1 text-muted-foreground aria-[current=page]:text-foreground";

function TabFace({
  icon: Icon,
  label,
  current = false,
}: {
  icon: ComponentType<{ size?: number; className?: string }>;
  label: string;
  current?: boolean;
}) {
  return (
    <>
      <span
        aria-hidden
        className={cn(
          "flex h-[28px] w-[52px] items-center justify-center rounded-full",
          current && "bg-selected text-selected-foreground",
        )}
      >
        <Icon size={22} />
      </span>
      {/* Follows the text size up to what a quarter of a phone can hold. */}
      <span
        className={cn(
          "max-w-full truncate text-[clamp(11px,0.6875rem,14px)] leading-tight",
          current && "font-medium",
        )}
      >
        {label}
      </span>
    </>
  );
}

/**
 * The workspace shell's navigation on a phone, where the sidebar is a drawer
 * (docs/design/mobile-experience.md, "Navigation"). Below `md` by CSS, so it
 * is right on the first paint. In the page's flow rather than fixed: the
 * content above ends where it starts. The safe area is `#root`'s padding,
 * which it stands on.
 *
 * `--tab-bar-height` on `:root` tells what is fixed to the bottom edge (the
 * upload panel, toasts) how much to clear.
 */
export function MobileTabBar({
  workspaceSlug,
  workspace,
}: {
  /** The slug links are built from; undefined on `/documents` and `/settings`. */
  workspaceSlug?: string;
  workspace?: Workspace;
}) {
  const { pathname } = useLocation();
  const { openMobile, setOpenMobile } = useSidebar();
  const switcher = useQuickSwitcher();
  const { data: channels } = useChannels(
    workspace?.chatEnabled ? workspace.id : undefined,
  );
  const unread = channels ? chatBadgeCount(channels) : 0;

  useLayoutEffect(() => {
    const { style } = document.documentElement;
    style.setProperty("--tab-bar-height", `${TAB_BAR_PX}px`);
    return () => {
      style.removeProperty("--tab-bar-height");
    };
  }, []);

  const t = mobileShellMessages();
  const nav = navMessages();
  const at = (section: string) =>
    workspaceSlug ? `/w/${workspaceSlug}/${section}` : `/${section}`;
  // The section, whichever of the workspace's slug or id the URL carries.
  const section = pathname.replace(/^\/w\/[^/]+/, "").split("/")[1];
  const onDocuments = section === "documents";
  const onChat = section === "chat";

  return (
    <nav
      aria-label={t.tabs}
      data-slot="mobile-tab-bar"
      style={{ height: TAB_BAR_PX }}
      className="flex shrink-0 items-stretch border-t bg-background px-1 md:hidden in-data-keyboard:hidden"
    >
      <Link
        to={at("documents")}
        aria-current={onDocuments ? "page" : undefined}
        className={TAB_CLASS}
      >
        <TabFace icon={IconFolder} label={nav.documents} current={onDocuments} />
      </Link>
      {workspace?.chatEnabled && (
        <Link
          to={at("chat")}
          aria-current={onChat ? "page" : undefined}
          className={TAB_CLASS}
        >
          <TabFace icon={IconMessages} label={nav.chat} current={onChat} />
          {unread > 0 && (
            <>
              <span className="sr-only">
                {shellMessages().header.unreadSuffix(unread)}
              </span>
              <span
                aria-hidden
                className="absolute top-1 left-[calc(50%+4px)] flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-medium text-primary-foreground"
              >
                {unread > 99 ? "99+" : unread}
              </span>
            </>
          )}
        </Link>
      )}
      {/* Its place is kept while the workspace resolves, so that More does
          not move from under a finger. */}
      {(switcher || pathname.startsWith("/w/")) && (
        <button
          type="button"
          aria-haspopup="dialog"
          disabled={!switcher}
          onClick={switcher?.open}
          className={TAB_CLASS}
        >
          <TabFace icon={IconSearch} label={t.search} />
        </button>
      )}
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={openMobile}
        onClick={() => setOpenMobile(true)}
        className={TAB_CLASS}
      >
        <TabFace icon={IconMenu2} label={t.more} />
      </button>
    </nav>
  );
}
