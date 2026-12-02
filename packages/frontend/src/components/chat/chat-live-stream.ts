import { chatStreamUrl } from "@/api/chat";
import { withPresenceState } from "@/api/chat-live";
import { parseStreamMessage } from "./chat-cache";
import {
  applyPresenceEvent,
  parseStreamPresence,
  resetPresence,
} from "./use-presence";
import { reportedPresence, setPresenceConnection } from "./use-presence-reporter";
import { applyTypingEvent, clearTypist, parseStreamTyping } from "./use-typing";

/** Where this tab opens the chat stream: with its presence state. */
export function liveChatStreamUrl(): string {
  return withPresenceState(chatStreamUrl(), reportedPresence());
}

/** The connection id a `ready` frame carries, or null (an older backend). */
export function readyConnectionId(raw: string): string | null {
  try {
    const v: unknown = JSON.parse(raw);
    if (v && typeof v === "object") {
      const id = (v as { connectionId?: unknown }).connectionId;
      if (typeof id === "string" && id !== "") return id;
    }
  } catch {
    // `ready {}` from before presence, or anything unparseable.
  }
  return null;
}

/**
 * The stream listeners for typing and presence
 * (docs/design/chat-presence.md § Frontend structure), added beside the
 * message listeners of `useChatStream`. A `ready` names this connection for
 * the presence reporter and drops presence that frames may have missed; a
 * `message` ends its author's typing line where it landed.
 */
export function liveStreamListeners(): [string, EventListener][] {
  return [
    [
      "ready",
      ((event: MessageEvent<string>) => {
        setPresenceConnection(readyConnectionId(event.data));
        resetPresence();
      }) as EventListener,
    ],
    [
      "typing",
      ((event: MessageEvent<string>) => {
        const e = parseStreamTyping(event.data);
        if (e) applyTypingEvent(e);
      }) as EventListener,
    ],
    [
      "presence",
      ((event: MessageEvent<string>) => {
        const e = parseStreamPresence(event.data);
        if (e) applyPresenceEvent(e);
      }) as EventListener,
    ],
    [
      "message",
      ((event: MessageEvent<string>) => {
        const e = parseStreamMessage(event.data);
        if (e) clearTypist(e.channelId, e.threadRootId, e.authorId);
      }) as EventListener,
    ],
  ];
}
