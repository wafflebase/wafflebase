import type { ChannelSummary } from "@/api/chat";
import { chatPageMessages } from "./messages";

export type ChatPane = "list" | "conversation" | "thread";

/**
 * Which panes the Chat page shows. From `dock` (768px) up the channel list
 * and the conversation sit side by side, with a thread column when one is
 * open. `onePane` — a phone, or a 640–767px viewport whose sidebar leaves the
 * page ~400px — has room for one, and the deepest open level wins, so the
 * back button steps up one level at a time. A thread without a channel cannot
 * be shown and is ignored.
 */
export function chatLayout({
  onePane,
  channelId,
  threadId,
}: {
  onePane: boolean;
  channelId: string | null;
  threadId: string | null;
}): { show: ChatPane[] } {
  const hasThread = !!channelId && !!threadId;
  if (onePane) {
    if (hasThread) return { show: ["thread"] };
    if (channelId) return { show: ["conversation"] };
    return { show: ["list"] };
  }
  return {
    show: hasThread
      ? ["list", "conversation", "thread"]
      : ["list", "conversation"],
  };
}

/**
 * Which channel actions to offer. Everyone is always in the default channel,
 * so it has no Add people, Leave or Archive; it can still be renamed.
 */
export function channelMenu(channel: ChannelSummary | undefined) {
  const room = !!channel && channel.kind !== "dm";
  const live = room && !channel.archived;
  const edit = live && channel.canManage;
  const addPeople = live && channel.isMember && !channel.isDefault;
  const archive = room && channel.canManage && !channel.isDefault;
  const leave = room && channel.isMember && !channel.isDefault;
  return { edit, addPeople, archive, leave, any: edit || addPeople || archive || leave };
}

/**
 * The browser tab's title on the Chat page: "#q4-planning · Chat —
 * Wafflebase". The "(3) " before it is not the page's: `ChatStreamHost` puts
 * the Chat badge's count there on every route (`lib/page-title.ts`).
 */
export function chatTitle(
  channel: ChannelSummary | undefined,
  label: string,
): string {
  const t = chatPageMessages().page;
  return channel
    ? t.title(channel.kind === "dm" ? label : `#${label}`)
    : t.titleDefault;
}
