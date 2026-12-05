import * as React from "react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Check, ChevronsUpDown, PlusIcon } from "lucide-react";

import { WaffleLogo } from "@/components/waffle-logo";
import { NavMain } from "@/components/nav-main";
import { NavSecondary } from "@/components/nav-secondary";
import { NavUser } from "@/components/nav-user";
import { WorkspaceOnline } from "@/components/workspace-online";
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
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { fetchMe } from "@/api/auth";
import type { Workspace } from "@/api/workspaces";
import {
  ACTIVE_REFRESH_MS,
  activeDocumentsKey,
  createWorkspace,
  fetchActiveDocuments,
} from "@/api/workspaces";
import { chatBadgeCount } from "@/components/chat/chat-cache";
import { useChannels } from "@/components/chat/use-chat";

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

  // The badge only reads the channel list; `ChatStreamHost` keeps it live.
  const { data: chatChannels } = useChannels(
    me ? currentWorkspace?.id : undefined,
  );
  const chatUnread = chatChannels ? chatBadgeCount(chatChannels) : 0;

  // How many documents someone else is in right now. Same query key and
  // cadence as the Active now page, so having the page open costs no second
  // request — and arriving on it from the sidebar shows what the badge
  // counted. That means keying on what the page keys on: the workspace
  // segment of the URL, which is the slug the nav links carry but may also
  // be an id (`Layout` resolves either). Off a workspace route — the editor
  // shells, which mount this sidebar too — there is no segment, so fall back
  // to the slug those nav links would use.
  const { workspaceId: workspaceParam } = useParams<{ workspaceId?: string }>();
  const activeWorkspaceId = me
    ? (workspaceParam ?? currentWorkspace?.slug)
    : undefined;
  const { data: activeDocs } = useQuery({
    queryKey: activeDocumentsKey(activeWorkspaceId ?? ""),
    queryFn: () => fetchActiveDocuments(activeWorkspaceId!),
    enabled: !!activeWorkspaceId,
    refetchInterval: ACTIVE_REFRESH_MS,
    refetchIntervalInBackground: false,
  });
  const activeCount = activeDocs?.length ?? 0;

  const mainItems = React.useMemo(
    () =>
      items.main.map((item) => {
        if (item.url.endsWith("/chat")) return { ...item, badge: chatUnread };
        if (item.url.endsWith("/active")) {
          return {
            ...item,
            badge: activeCount,
            badgeLabel: "with someone in them",
          };
        }
        return item;
      }),
    [items.main, chatUnread, activeCount],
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
                      {currentWorkspace?.name || "Select workspace"}
                    </span>
                    <ChevronsUpDown className="ml-auto h-4 w-4 shrink-0 opacity-50" />
                  </SidebarMenuButton>
                </DropdownMenuTrigger>
                {/* Every row keeps the same 16px leading slot: a check on
                    the current workspace (a wash would read as hover, which
                    the menu already paints on the focused row), empty on the
                    others, the plus on "New workspace", so the names line
                    up in one column. */}
                <DropdownMenuContent align="start" className="w-56">
                  {workspaces.map((ws) => (
                    <DropdownMenuItem
                      key={ws.id}
                      onClick={() => {
                        onWorkspaceChange?.(ws.slug);
                        if (isMobile) setOpenMobile(false);
                      }}
                    >
                      {ws.id === currentWorkspace?.id ? (
                        <Check aria-label="Current workspace" className="size-4" />
                      ) : (
                        <span aria-hidden className="size-4 shrink-0" />
                      )}
                      <span className="truncate">{ws.name}</span>
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuItem onClick={() => setDialogOpen(true)}>
                    <PlusIcon className="size-4" />
                    New workspace
                  </DropdownMenuItem>
                </DropdownMenuContent>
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
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <NavMain items={mainItems} workspace={currentWorkspace} />
        <WorkspaceOnline workspaceId={currentWorkspace?.id} meId={me?.id} />
        <NavSecondary items={items.secondary} className="mt-auto" />
      </SidebarContent>
      <SidebarFooter>
        <NavUser user={me!} />
      </SidebarFooter>
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>Create workspace</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleCreateSubmit();
            }}
          >
            <Input
              aria-label="Workspace name"
              placeholder="Workspace name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              autoFocus
            />
            <DialogFooter className="mt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!newName.trim() || createWorkspaceMutation.isPending}
              >
                Create
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Sidebar>
  );
}
