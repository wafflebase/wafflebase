import { useEffect, useRef } from "react";
import {
  getVisitorId,
  newSessionId,
  sendViewEvents,
  type ViewEventType,
} from "@/api/analytics";

export const HEARTBEAT_MS = 30_000;

/** One event of a viewing session, handed to the session's sender. */
export interface ViewSessionEvent {
  sessionId: string;
  visitorId: string;
  eventType: ViewEventType;
  target?: string;
  /** True on teardown: the request must survive the page going away. */
  beacon: boolean;
}

/**
 * Sends one event of the session for `sessionKey`. Taking the key keeps a
 * session's last event (its close, on a key change) on its own key.
 */
export type ViewSessionSender = (
  sessionKey: string,
  event: ViewSessionEvent,
) => void;

interface SessionOptions {
  /**
   * What is being viewed (a share token, a document id). A new key closes
   * the session and opens another; empty means no session.
   */
  sessionKey: string;
  enabled: boolean;
  /** Current tab/slide identifier; a change emits a `tabchange` event. */
  target?: string;
  /** Where events go; a new function is not a new session. */
  send: ViewSessionSender;
}

interface OpenSession {
  key: string;
  sessionId: string;
  visitorId: string;
  send: ViewSessionSender;
}

/**
 * Records one viewing session: open on mount, periodic heartbeat while the
 * tab is visible, tabchange on target change, and close (as a beacon) on
 * pagehide or teardown. The sender decides which ingest hears it, so share
 * links and signed-in members share this lifecycle. All sends are
 * fire-and-forget.
 */
export function useViewSession({
  sessionKey,
  enabled,
  target,
  send,
}: SessionOptions): void {
  const sessionRef = useRef<OpenSession | null>(null);
  const lastTarget = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!enabled || !sessionKey) return;
    const session: OpenSession = {
      key: sessionKey,
      sessionId: newSessionId(),
      visitorId: getVisitorId(),
      send,
    };
    sessionRef.current = session;
    lastTarget.current = target;

    const emit = (eventType: ViewEventType, beacon = false) =>
      send(sessionKey, {
        sessionId: session.sessionId,
        visitorId: session.visitorId,
        eventType,
        target: lastTarget.current,
        beacon,
      });

    emit("open");

    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") emit("heartbeat");
    }, HEARTBEAT_MS);

    const onHide = () => emit("close", true);
    window.addEventListener("pagehide", onHide);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("pagehide", onHide);
      if (sessionRef.current === session) sessionRef.current = null;
      emit("close", true);
    };
    // `target` seeds the session; its later changes are tabchanges below.
    // `send` is bound per session: only the key and the switch restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionKey, enabled]);

  // Emit tabchange when the target changes within an open session.
  useEffect(() => {
    const session = sessionRef.current;
    if (!enabled || !session) return;
    if (target === lastTarget.current) return;
    lastTarget.current = target;
    // The sender the session opened with, so one session never reports
    // through two senders.
    session.send(session.key, {
      sessionId: session.sessionId,
      visitorId: session.visitorId,
      eventType: "tabchange",
      target,
      beacon: false,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);
}

const sendShareEvent: ViewSessionSender = (shareToken, event) =>
  sendViewEvents({ shareToken, ...event });

interface Options {
  shareToken: string;
  enabled: boolean;
  /** Current tab/slide identifier; a change emits a `tabchange` event. */
  target?: string;
}

/** Records a share-link viewing session against the public ingest. */
export function useViewAnalytics({
  shareToken,
  enabled,
  target,
}: Options): void {
  useViewSession({
    sessionKey: shareToken,
    enabled,
    target,
    send: sendShareEvent,
  });
}
