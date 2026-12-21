import {
  IconBook,
  IconDotsVertical,
  IconExternalLink,
  IconLogout,
  IconUserCog,
} from "@tabler/icons-react";

import { useAnyWorkspaceChatEnabled } from "@/hooks/use-workspace-chat-enabled";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  AVATAR_INITIALS_CLASS,
  AVATAR_SIZE_CLASS,
  avatarInitials,
} from "@/components/avatar-size";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { AwayMenuItem } from "@/components/chat/away-menu-item";
import { ChangeServerMenuItem } from "@/components/change-server-menu-item";
import { shellMessages } from "@/components/shell.messages";
import { logout } from "@/api/auth";
import { User } from "@/types/users";
import { useOpenAccountSettings } from "@/app/settings/use-account-settings";
import { DOCUMENTATION_URL } from "@/app/home/site-pages";
import { AdminMenuGroup } from "@/components/admin-menu-group";
import {
  adminWaitingTotal,
  useAdminSummary,
} from "@/components/use-admin-summary";

/**
 * Renders the NavUser component.
 */
export function NavUser({ user }: { user: User }) {
  const { isMobile, setOpenMobile } = useSidebar();
  const openSettings = useOpenAccountSettings();
  // The same circle and initials rule as the editor presence stack, so the
  // signed-in user reads as one person across the sidebar and the header.
  const initials = avatarInitials(user.username);
  const handleLogout = async () => {
    await logout();
  };
  const t = shellMessages();
  const isAdmin = user.isAdmin === true;
  const { data: adminSummary } = useAdminSummary(isAdmin);
  const adminWaiting = isAdmin && adminWaitingTotal(adminSummary) > 0;
  const chatAnywhere = useAnyWorkspaceChatEnabled();

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            {/* Open is the hover wash, not the butter `sidebar-accent`:
                butter marks the chosen page, and an open menu is not a
                second chosen row. */}
            <SidebarMenuButton
              size="lg"
              className="data-[state=open]:bg-sidebar-hover data-[state=open]:text-sidebar-foreground cursor-pointer"
            >
              <span className="relative shrink-0">
                <Avatar className={AVATAR_SIZE_CLASS[32]}>
                  {user.photo && (
                    <AvatarImage src={user.photo} alt={user.username} />
                  )}
                  <AvatarFallback className={AVATAR_INITIALS_CLASS[32]}>
                    {initials}
                  </AvatarFallback>
                </Avatar>
                {/* Something waits in an admin queue. Ringed in the sidebar
                    colour so it reads on any photo. */}
                {adminWaiting && (
                  <span
                    data-testid="admin-waiting-dot"
                    aria-hidden
                    className="bg-sidebar-mark ring-sidebar absolute -top-px -right-px size-2.5 rounded-full ring-2"
                  />
                )}
              </span>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-medium">{user.username}</span>
                <span className="text-sidebar-muted-foreground truncate text-xs">
                  {user.email}
                </span>
                {adminWaiting && (
                  <span className="sr-only">, {t.account.adminWaiting}</span>
                )}
              </div>
              <IconDotsVertical className="ml-auto size-4" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-[--radix-dropdown-menu-trigger-width] min-w-56 rounded-lg"
            side={isMobile ? "bottom" : "right"}
            align="end"
            sideOffset={4}
          >
            <DropdownMenuLabel className="p-0 font-normal">
              <div className="flex items-center gap-2 px-1 py-1.5 text-left text-sm">
                <Avatar className={AVATAR_SIZE_CLASS[32]}>
                  {user.photo && (
                    <AvatarImage src={user.photo} alt={user.username} />
                  )}
                  <AvatarFallback className={AVATAR_INITIALS_CLASS[32]}>
                    {initials}
                  </AvatarFallback>
                </Avatar>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-medium">{user.username}</span>
                  <span className="text-muted-foreground truncate text-xs">
                    {user.email}
                  </span>
                </div>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {/* Away is chat presence, so it shows only once some workspace
                has chat on (chat is opt-in per workspace). */}
            {chatAnywhere && (
              <>
                <AwayMenuItem />
                {/* The mode lives in Settings → Appearance, with System
                    beside Light and Dark; a two-state toggle here could not
                    show it. */}
                <DropdownMenuSeparator />
              </>
            )}
            {/* Inside a workspace the sidebar's Settings is the workspace's;
                the account's own settings (profile, Delete account) are only
                reachable from here, which App Review 5.1.1(v) requires. They
                open over the current page, so an open document stays open. */}
            <DropdownMenuItem
              className="cursor-pointer"
              onSelect={() => {
                if (isMobile) setOpenMobile(false);
                openSettings();
              }}
            >
              <IconUserCog />
              {t.account.settings}
            </DropdownMenuItem>
            {/* Help, not a setting, and the one used often: kept here, two
                clicks from anywhere. The settings footer repeats it beside
                Support, Terms and Privacy. */}
            <DropdownMenuItem asChild className="cursor-pointer">
              <a
                href={DOCUMENTATION_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                <IconBook />
                {t.account.documentation}
                <IconExternalLink
                  aria-hidden="true"
                  className="ml-auto opacity-50"
                />
              </a>
            </DropdownMenuItem>
            {isAdmin && (
              <AdminMenuGroup
                summary={adminSummary}
                onNavigate={() => {
                  if (isMobile) setOpenMobile(false);
                }}
              />
            )}
            <DropdownMenuSeparator />
            <ChangeServerMenuItem />
            <DropdownMenuItem onClick={handleLogout} className="cursor-pointer">
              <IconLogout />
              {t.account.signOut}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
