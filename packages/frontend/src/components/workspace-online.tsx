import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
} from "react";
import { Link } from "react-router-dom";
import { IconChevronRight } from "@tabler/icons-react";

import { avatarInitials } from "@/components/avatar-size";
import { PresenceMark } from "@/components/chat/presence-mark";
import { ProfileCard } from "@/components/chat/profile-card";
import {
  presenceOf,
  presenceWord,
  usePresence,
  usePresenceLoaded,
  usePresenceVersion,
} from "@/components/chat/use-presence";
import {
  ONLINE_GROUP_LIMIT,
  groupOnline,
  useFrozenGroups,
  type OnlineGroups,
  type OnlineMember,
  type OnlineState,
} from "@/components/chat/workspace-online-order";
import { useWorkspaceMembersQuery } from "@/components/comments/use-workspace-members";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { shellMessages } from "@/components/shell.messages";

/** Per-viewer convenience: whether the Offline disclosure is expanded. */
const OFFLINE_OPEN_KEY = "wafflebase:sidebar-online-offline-open";

function readOfflineOpen(): boolean {
  try {
    return window.localStorage.getItem(OFFLINE_OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

function writeOfflineOpen(open: boolean): void {
  try {
    window.localStorage.setItem(OFFLINE_OPEN_KEY, open ? "1" : "0");
  } catch {
    // Storage blocked: the disclosure still works for this session.
  }
}

/** Membership and order of every group, plus each row's profile. */
function groupsSignature(groups: OnlineGroups): string {
  return JSON.stringify(
    [groups.active, groups.away, groups.offline].map((list) =>
      list.map((m) => [m.userId, m.username, m.photo ?? ""]),
    ),
  );
}

/**
 * The sidebar's "Online" section (docs/design/chat-presence.md § Workspace
 * online list): who in the workspace has Wafflebase open, active then away,
 * with everyone else behind an Offline disclosure. Not rendered until both
 * the member list and the presence snapshot are known, so unknown never
 * reads as everyone offline.
 */
export function WorkspaceOnline({
  workspaceId,
  meId,
}: {
  workspaceId: string | undefined;
  meId: number | undefined;
}) {
  const { members, roles, query } = useWorkspaceMembersQuery(workspaceId);
  const presenceLoaded = usePresenceLoaded(workspaceId);
  // First shown once both are known. After that, a stream reconnect drops
  // the snapshot while it reloads; the section stays, its order held, so
  // the sidebar does not jump on every reconnect.
  const [shownFor, setShownFor] = useState<string>();
  if (workspaceId && presenceLoaded && query.data && shownFor !== workspaceId) {
    setShownFor(workspaceId);
  }
  if (!workspaceId || meId === undefined || !query.data) return null;
  if (shownFor !== workspaceId) return null;
  // Keyed by workspace: the freeze inputs (pointer, focus, open cards) and
  // the expanded groups start fresh in another workspace.
  return (
    <OnlineSection
      key={workspaceId}
      workspaceId={workspaceId}
      meId={meId}
      reloading={!presenceLoaded}
      members={members}
      isOwner={!!roles?.some((m) => m.user.id === meId && m.role === "owner")}
      inviteHref={`/w/${query.data.slug || workspaceId}/settings#members`}
    />
  );
}

/**
 * The ready section. The order holds still while the pointer or focus is in
 * it, a profile card is open, or the snapshot is reloading.
 */
function OnlineSection({
  workspaceId,
  meId,
  reloading,
  members,
  isOwner,
  inviteHref,
}: {
  workspaceId: string;
  meId: number;
  reloading: boolean;
  members: (OnlineMember & { kind?: "person" | "bot" })[];
  isOwner: boolean;
  inviteHref: string;
}) {
  const version = usePresenceVersion(workspaceId);
  const sectionRef = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const descId = useId();

  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [cardsOpen, setCardsOpen] = useState(0);
  const [offlineOpen, setOfflineOpen] = useState(readOfflineOpen);
  const [expanded, setExpanded] = useState<ReadonlySet<OnlineState>>(
    () => new Set(),
  );
  // The first row a "+N more" revealed: focus moves there, since the button
  // that had it is gone.
  const [focusTarget, setFocusTarget] = useState<string | null>(null);

  // The viewer's own state is in the account menu; bots have no presence.
  const others = useMemo<OnlineMember[]>(
    () =>
      members
        .filter((m) => m.kind !== "bot" && m.userId !== String(meId))
        .map(({ userId, username, photo }) => ({ userId, username, photo })),
    [members, meId],
  );
  const latest = useMemo(
    () =>
      groupOnline(others, (userId) =>
        presenceOf(workspaceId, Number(userId)) ?? "offline",
      ),
    // `version` bumps on every presence change, which `presenceOf` reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [others, workspaceId, version],
  );
  // Most presence frames move no row (another workspace, a repeat, a mark
  // that only changes color): keep the groups' identity so the freeze does
  // not re-store them and memoized rows skip the render.
  const signature = groupsSignature(latest);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const groups = useMemo(() => latest, [signature]);
  const shown = useFrozenGroups(
    groups,
    reloading || hovered || focused || cardsOpen > 0,
  );

  useLayoutEffect(() => {
    if (!focusTarget) return;
    setFocusTarget(null);
    sectionRef.current
      ?.querySelector<HTMLElement>(
        `[data-online-user="${CSS.escape(focusTarget)}"]`,
      )
      ?.focus();
  }, [focusTarget]);
  // Removing the focused node (a row whose person left, an expander) fires
  // no blur: drop the focus freeze once focus is no longer inside.
  useEffect(() => {
    if (focused && !sectionRef.current?.contains(document.activeElement)) {
      setFocused(false);
    }
  }, [focused, shown, expanded, offlineOpen]);

  const onCardOpenChange = useCallback((open: boolean) => {
    setCardsOpen((n) => Math.max(0, n + (open ? 1 : -1)));
  }, []);
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setFocused(false);
    }
  };
  const toggleOffline = () => {
    const next = !offlineOpen;
    setOfflineOpen(next);
    writeOfflineOpen(next);
  };
  const expand = (state: OnlineState) => {
    setExpanded((prev) => new Set(prev).add(state));
    const first = shown[state][ONLINE_GROUP_LIMIT];
    if (first) setFocusTarget(first.userId);
  };

  const onlineCount = shown.active.length + shown.away.length;
  const t = shellMessages();

  const rowsOf = (state: OnlineState) => {
    const list = shown[state];
    const open = expanded.has(state) || list.length <= ONLINE_GROUP_LIMIT;
    const visible = open ? list : list.slice(0, ONLINE_GROUP_LIMIT);
    return (
      <>
        {visible.map((member) => (
          <OnlineRow
            key={member.userId}
            workspaceId={workspaceId}
            meId={meId}
            member={member}
            offline={state === "offline"}
            onCardOpenChange={onCardOpenChange}
          />
        ))}
        {!open && (
          <SidebarMenuItem>
            <SidebarMenuButton
              className="text-sidebar-foreground/70"
              onClick={() => expand(state)}
            >
              <span>
                {t.online.more(list.length - ONLINE_GROUP_LIMIT)}{" "}
                <span className="sr-only">{t.online.states[state]}</span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        )}
      </>
    );
  };

  return (
    <SidebarGroup
      ref={sectionRef}
      role="group"
      aria-labelledby={labelId}
      aria-describedby={descId}
      data-testid="workspace-online"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={onBlur}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <SidebarGroupLabel id={labelId}>
            {t.online.online(onlineCount)}
          </SidebarGroupLabel>
        </TooltipTrigger>
        <TooltipContent side="right">{t.online.hint}</TooltipContent>
      </Tooltip>
      {/* The tooltip only opens on hover: assistive tech gets it here. */}
      <span id={descId} className="sr-only">
        {t.online.hint}
      </span>
      <SidebarGroupContent>
        {others.length === 0 ? (
          <p className="px-2 py-1.5 text-xs text-sidebar-foreground/70">
            {t.online.onlyYou}
            {isOwner && (
              <>
                {" · "}
                <Link
                  to={inviteHref}
                  className="font-medium text-sidebar-foreground underline-offset-2 hover:underline"
                >
                  {t.online.invite}
                </Link>
              </>
            )}
          </p>
        ) : (
          <SidebarMenu>
            {onlineCount === 0 && (
              <li className="px-2 py-1.5 text-xs text-sidebar-foreground/70">
                {t.online.noOneElse}
              </li>
            )}
            {rowsOf("active")}
            {rowsOf("away")}
            {shown.offline.length > 0 && (
              <SidebarMenuItem>
                <SidebarMenuButton
                  aria-expanded={offlineOpen}
                  className="text-sidebar-foreground/70"
                  onClick={toggleOffline}
                >
                  <IconChevronRight
                    aria-hidden
                    className={cn(
                      "transition-transform",
                      offlineOpen && "rotate-90",
                    )}
                  />
                  <span>{t.online.offline(shown.offline.length)}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            {offlineOpen && rowsOf("offline")}
          </SidebarMenu>
        )}
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

const OnlineRow = memo(function OnlineRow({
  workspaceId,
  meId,
  member,
  offline,
  onCardOpenChange,
}: {
  workspaceId: string;
  meId: number;
  member: OnlineMember;
  /** A row in the Offline group: muted, no mark. */
  offline: boolean;
  onCardOpenChange: (open: boolean) => void;
}) {
  const userId = Number(member.userId);
  // On a phone the sidebar is a sheet pinned to the left edge: a card to
  // its right would run off the screen, so it opens below the row.
  const { isMobile } = useSidebar();
  // Live even while the order is frozen: a row may sit in a group its
  // person has just left until the pointer moves away.
  const word = presenceWord(usePresence(workspaceId, userId));
  // A row can unmount with its card open (the person left the workspace, or
  // the Offline group closed): count the card closed so the freeze ends.
  const cardOpen = useRef(false);
  const onOpenChange = useCallback(
    (open: boolean) => {
      cardOpen.current = open;
      onCardOpenChange(open);
    },
    [onCardOpenChange],
  );
  useEffect(
    () => () => {
      if (cardOpen.current) onCardOpenChange(false);
    },
    [onCardOpenChange],
  );
  return (
    <SidebarMenuItem>
      <ProfileCard
        workspaceId={workspaceId}
        user={{
          id: userId,
          username: member.username,
          photo: member.photo ?? null,
        }}
        me={meId}
        side={isMobile ? "bottom" : "right"}
        onOpenChange={onOpenChange}
      >
        <SidebarMenuButton
          data-online-user={member.userId}
          aria-label={
            word
              ? shellMessages().online.rowLabel(member.username, word)
              : member.username
          }
          className={cn(offline && "text-sidebar-foreground/70")}
        >
          <span aria-hidden className="relative flex shrink-0">
            <Avatar className="size-5">
              {member.photo && <AvatarImage src={member.photo} alt="" />}
              <AvatarFallback className="text-2xs">
                {avatarInitials(member.username)}
              </AvatarFallback>
            </Avatar>
            {!offline && (
              <PresenceMark
                workspaceId={workspaceId}
                userId={userId}
                // The away ring's hollow center matches the sidebar, not
                // the page background (a color theme tints the sidebar).
                className="ring-sidebar data-[presence=away]:bg-sidebar"
              />
            )}
          </span>
          <span>{member.username}</span>
        </SidebarMenuButton>
      </ProfileCard>
    </SidebarMenuItem>
  );
});
