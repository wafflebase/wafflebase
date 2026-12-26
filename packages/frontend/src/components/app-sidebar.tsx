import * as React from "react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronsUpDown } from "lucide-react";
import { IconSearch } from "@tabler/icons-react";

import { WaffleLogo } from "@/components/waffle-logo";
import { NavMain } from "@/components/nav-main";
import { NavSecondary } from "@/components/nav-secondary";
import { NavUser } from "@/components/nav-user";
import { WorkspaceOnline } from "@/components/workspace-online";
import { OnboardingCard } from "@/app/onboarding/onboarding-card";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { WorkspaceSwitcherMenu } from "@/components/workspace-switcher-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { NavItem } from "@/types/nav-items";
import { shellMessages } from "@/components/shell.messages";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { fetchMe } from "@/api/auth";
import type { Workspace } from "@/api/workspaces";
import { createWorkspace } from "@/api/workspaces";
import { chatBadgeCount } from "@/components/chat/chat-cache";
import { useChannels } from "@/components/chat/use-chat";
import { quickSwitcherMessages } from "@/components/quick-switcher/messages";
import { useQuickSwitcher } from "@/components/quick-switcher/use-quick-switcher";
import { QUICK_SWITCHER_SHORTCUT } from "@/components/quick-switcher/mod-k";
import { ariaKeyShortcuts, formatCombo } from "@wafflebase/core/keymap";

/**
 * The quick switcher's entry point (docs/design/quick-switcher.md): the
 * phone and touch way in, and a reminder of Mod+K for everyone else. Absent
 * outside a workspace, where there is no switcher.
 */
function SearchRow() {
  const switcher = useQuickSwitcher();
  const { setOpenMobile, isMobile } = useSidebar();
  if (!switcher) return null;
  const label = quickSwitcherMessages().entry;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        tooltip={label}
        aria-keyshortcuts={ariaKeyShortcuts(QUICK_SWITCHER_SHORTCUT)}
        onClick={() => {
          // The phone's sidebar is a sheet; it gives way to the switcher.
          if (isMobile) setOpenMobile(false);
          switcher.open();
        }}
        className="text-muted-foreground"
      >
        <IconSearch aria-hidden />
        <span>{label}</span>
        <kbd
          aria-hidden
          className="ml-auto shrink-0 rounded border bg-muted px-1 font-sans text-xs group-data-[collapsible=icon]:hidden pointer-coarse:hidden"
        >
          {formatCombo(QUICK_SWITCHER_SHORTCUT)}
        </kbd>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/**
 * Renders the AppSidebar component.
 */
export function AppSidebar({
  items,
  workspaces,
  currentWorkspace,
  onWorkspaceChange,
  ...props
}: React.ComponentProps<typeof Sidebar> & {
  items: {
    main: Array<NavItem>;
    secondary: Array<NavItem>;
  };
  workspaces?: Workspace[];
  currentWorkspace?: Workspace;
  onWorkspaceChange?: (id: string) => void;
}) {
  const { setOpenMobile, isMobile } = useSidebar();
  const { data: me, isLoading } = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
    retry: false,
  });

  // Chat is opt-in per workspace; off, the sidebar has no Chat item, no
  // badge and no Online list (its presence and "Message" are chat's).
  const chatEnabled = !!currentWorkspace?.chatEnabled;
  // The badge only reads the channel list; `ChatStreamHost` keeps it live.
  const { data: chatChannels } = useChannels(
    me && chatEnabled ? currentWorkspace?.id : undefined,
  );
  const chatUnread = chatChannels ? chatBadgeCount(chatChannels) : 0;
  const mainItems = React.useMemo(
    () =>
      items.main.map((item) =>
        item.url.endsWith("/chat") ? { ...item, badge: chatUnread } : item,
      ),
    [items.main, chatUnread],
  );

  const [dialogOpen, setDialogOpen] = useState(false);
  const [newName, setNewName] = useState("");

  const queryClient = useQueryClient();
  const createWorkspaceMutation = useMutation({
    mutationFn: (name: string) => createWorkspace({ name }),
    onSuccess: (ws) => {
      queryClient.invalidateQueries({ queryKey: ["workspaces"] });
      onWorkspaceChange?.(ws.slug);
      setDialogOpen(false);
      setNewName("");
    },
  });

  const handleCreateSubmit = () => {
    const trimmed = newName.trim();
    if (trimmed) {
      createWorkspaceMutation.mutate(trimmed);
    }
  };

  if (isLoading) {
    return null;
  }

  const t = shellMessages();

  return (
    <Sidebar collapsible="offcanvas" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          {/* No logo row: the workspace switcher heads the sidebar, as the
              workspace name does in Slack or Linear, and keeps its full
              width for the name. A logo link to `/` also sent you to the
              *first* workspace, not this one. The brand row (mark and
              wordmark) shows only where there is no switcher: no
              workspaces yet, or still loading. `fill-*` outranks the SVG's
              own `fill` attribute, so its mark takes the theme's
              `--sidebar-mark` (syrup in Maple). */}
          {workspaces && workspaces.length > 0 ? (
            <SidebarMenuItem>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <SidebarMenuButton className="w-full justify-between">
                    <span className="truncate text-sm font-medium">
                      {currentWorkspace?.name || t.sidebar.selectWorkspace}
                    </span>
                    <ChevronsUpDown className="ml-auto h-4 w-4 shrink-0 opacity-50" />
                  </SidebarMenuButton>
                </DropdownMenuTrigger>
                <WorkspaceSwitcherMenu
                  workspaces={workspaces}
                  currentWorkspaceId={currentWorkspace?.id}
                  onSelect={(ws) => {
                    onWorkspaceChange?.(ws.slug);
                    if (isMobile) setOpenMobile(false);
                  }}
                  onNewWorkspace={() => setDialogOpen(true)}
                />
              </DropdownMenu>
            </SidebarMenuItem>
          ) : (
            <SidebarMenuItem>
              {/* Same button box as the switcher, which replaces it once
                  the workspaces load, so the header does not change height. */}
              <SidebarMenuButton asChild>
                <Link to="/">
                  <WaffleLogo size={20} className="fill-sidebar-mark size-5!" />
                  <span className="wordmark text-[17px]">Wafflebase</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
          <SearchRow />
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <NavMain items={mainItems} workspace={currentWorkspace} />
        {chatEnabled && (
          <WorkspaceOnline workspaceId={currentWorkspace?.id} meId={me?.id} />
        )}
        <NavSecondary items={items.secondary} className="mt-auto" />
      </SidebarContent>
      <SidebarFooter>
        <OnboardingCard
          workspaceSlug={currentWorkspace?.slug}
          chatEnabled={chatEnabled}
        />
        <NavUser user={me!} />
      </SidebarFooter>
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent phone="sheet" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>{t.sidebar.createWorkspace}</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleCreateSubmit();
            }}
          >
            <Input
              aria-label={t.sidebar.workspaceName}
              placeholder={t.sidebar.workspaceName}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              enterKeyHint="done"
              autoFocus
            />
            <DialogFooter className="mt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
              >
                {t.common.cancel}
              </Button>
              <Button
                type="submit"
                disabled={!newName.trim() || createWorkspaceMutation.isPending}
              >
                {t.common.create}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Sidebar>
  );
}
