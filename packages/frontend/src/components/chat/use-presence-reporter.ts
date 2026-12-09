import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { parseDocumentPath } from "@wafflebase/core/document-link";

import { putPresence, type PresenceState } from "@/api/chat-live";

/** No input for this long is away, visible or not (Slack's desktop rule). */
export const IDLE_MS = 10 * 60_000;
/** Hidden for this long is away; an alt-tab and back does not flicker. */
export const HIDDEN_GRACE_MS = 2 * 60_000;
/** The heartbeat; the server's TTL is 150 s, more than three of these. */
export const HEARTBEAT_MS = 45_000;
/** Input is sampled at most this often. */
const INPUT_SAMPLE_MS = 15_000;

/** What the reporter needs from the page; injected so tests drive it. */
export interface ReporterEnv {
  now(): number;
  visible(): boolean;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  /** Sends one report; false means the server lost the connection. */
  send(
    connectionId: string,
    state: PresenceState,
    documentId: string | null,
  ): Promise<boolean>;
}

/**
 * This tab's presence (docs/design/chat-presence.md § One connection's
 * state): `active` while the page is visible and has had input in the last
 * ten minutes; `away` once it has been hidden for two minutes or idle for
 * ten. Returning is instant, going away waits. A change is reported at once
 * and the state is repeated every 45 s as the heartbeat, for the connection
 * the stream's `ready` named. Without one (an older backend, or the server
 * forgot the connection) nothing is sent until the next `ready`. Each report
 * also carries the document the tab shows, and moving to another document is
 * reported at once.
 */
export class PresenceReporter {
  private state: PresenceState;
  private lastInput: number;
  private hiddenSince: number | null;
  private lastSample = -Infinity;
  private connectionId: string | null = null;
  private documentId: string | null = null;
  private heartbeat: unknown = null;
  private sending = false;
  private resend = false;
  private decay: unknown = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly env: ReporterEnv) {
    this.lastInput = env.now();
    this.hiddenSince = env.visible() ? null : env.now();
    this.state = this.compute();
    this.schedule();
  }

  /** What the tab is now: also what a new stream opens with. */
  current(): PresenceState {
    return this.state;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The stream's `ready`: its connection id, or null for none. */
  setConnection(connectionId: string | null): void {
    if (connectionId === this.connectionId) return;
    this.connectionId = connectionId;
    this.stopHeartbeat();
    // The row was created with the state the stream URL carried; report
    // now in case the tab changed while the stream was opening.
    if (connectionId) this.report();
  }

  /** The document the tab shows now, or null for none. */
  setDocument(documentId: string | null): void {
    if (documentId === this.documentId) return;
    this.documentId = documentId;
    this.report();
  }

  /** Report now, not at the next heartbeat. */
  reportNow(): void {
    this.report();
  }

  /** `pointerdown`, `keydown`, `wheel`, `touchstart`, sampled. */
  input(): void {
    const now = this.env.now();
    if (this.state === "active" && now - this.lastSample < INPUT_SAMPLE_MS) {
      return;
    }
    this.lastSample = now;
    this.lastInput = now;
    this.update();
  }

  visibilityChanged(): void {
    const visible = this.env.visible();
    if (visible) {
      this.hiddenSince = null;
      // Coming back to the tab is attention: it counts as input.
      this.lastInput = this.env.now();
    } else if (this.hiddenSince === null) {
      this.hiddenSince = this.env.now();
    }
    this.update();
  }

  dispose(): void {
    this.stopHeartbeat();
    if (this.decay !== null) this.env.clearTimeout(this.decay);
    this.decay = null;
    this.connectionId = null;
  }

  private compute(): PresenceState {
    const now = this.env.now();
    if (this.hiddenSince !== null && now - this.hiddenSince >= HIDDEN_GRACE_MS) {
      return "away";
    }
    if (now - this.lastInput >= IDLE_MS) return "away";
    return "active";
  }

  private update(): void {
    const next = this.compute();
    const changed = next !== this.state;
    this.state = next;
    this.schedule();
    if (!changed) return;
    for (const listener of this.listeners) listener();
    this.report();
  }

  /** Wake when the state would next decay to away on its own. */
  private schedule(): void {
    if (this.decay !== null) this.env.clearTimeout(this.decay);
    this.decay = null;
    if (this.state === "away" && this.compute() === "away") return;
    const now = this.env.now();
    const idleAt = this.lastInput + IDLE_MS;
    const hiddenAt =
      this.hiddenSince === null ? Infinity : this.hiddenSince + HIDDEN_GRACE_MS;
    const at = Math.min(idleAt, hiddenAt);
    this.decay = this.env.setTimeout(
      () => {
        this.decay = null;
        this.update();
      },
      Math.max(0, at - now),
    );
  }

  /** Send the state now, then every heartbeat. */
  private report(): void {
    this.stopHeartbeat();
    if (!this.connectionId) return;
    this.transmit();
    this.heartbeat = this.env.setTimeout(() => {
      this.heartbeat = null;
      this.report();
    }, HEARTBEAT_MS);
  }

  /**
   * One report in flight at a time: two sent together may land in either
   * order, and the server would keep the older document until the next
   * heartbeat. A report asked for meanwhile goes after it, with what is
   * current then.
   */
  private transmit(): void {
    if (this.sending) {
      this.resend = true;
      return;
    }
    const connectionId = this.connectionId;
    if (!connectionId) return;
    this.sending = true;
    this.env
      .send(connectionId, this.state, this.documentId)
      .then((known) => {
        if (!known && this.connectionId === connectionId) {
          this.connectionId = null;
          this.stopHeartbeat();
        }
      })
      .catch(() => {
        // A failed report is retried by the next heartbeat.
      })
      .finally(() => {
        this.sending = false;
        if (!this.resend) return;
        this.resend = false;
        this.transmit();
      });
  }

  private stopHeartbeat(): void {
    if (this.heartbeat !== null) this.env.clearTimeout(this.heartbeat);
    this.heartbeat = null;
  }
}

let reporter: PresenceReporter | null = null;

/** This tab's current state, for the stream URL; active before any reporter. */
export function reportedPresence(): PresenceState {
  return reporter?.current() ?? "active";
}

/** The stream's `ready` named this connection (or none, an older backend). */
export function setPresenceConnection(connectionId: string | null): void {
  reporter?.setConnection(connectionId);
}

/**
 * Report this tab's state and document now: turning "Show which document
 * I'm in" back on stores no document until a tab reports one.
 */
export function reportPresenceNow(): void {
  reporter?.reportNow();
}

/**
 * The id of the document a route shows (`/s/<id>`, `/d/<id>`, … and the
 * file viewer's `/f/<id>`), or null for any other page.
 */
export function documentIdOfPath(pathname: string): string | null {
  return parseDocumentPath(pathname)?.documentId ?? null;
}

const INPUT_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart"] as const;

/**
 * Mount this tab's reporter, once per signed-in session (`ChatStreamHost`).
 * Pointer *movement* is not input: a cursor resting on the window is not
 * attention. The route says which document the tab shows.
 */
export function usePresenceReporter(enabled: boolean): void {
  const documentId = documentIdOfPath(useLocation().pathname);
  useEffect(() => {
    if (!enabled || typeof document === "undefined") return;
    const r = new PresenceReporter({
      now: () => Date.now(),
      visible: () => document.visibilityState !== "hidden",
      setTimeout: (fn, ms) => window.setTimeout(fn, ms),
      clearTimeout: (h) => window.clearTimeout(h as number),
      send: putPresence,
    });
    reporter = r;
    const onInput = () => r.input();
    const onVisibility = () => r.visibilityChanged();
    for (const type of INPUT_EVENTS) {
      window.addEventListener(type, onInput, { passive: true, capture: true });
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      for (const type of INPUT_EVENTS) {
        window.removeEventListener(type, onInput, { capture: true });
      }
      document.removeEventListener("visibilitychange", onVisibility);
      r.dispose();
      if (reporter === r) reporter = null;
    };
  }, [enabled]);
  // After the effect above, so a new reporter learns the document at once.
  useEffect(() => {
    if (enabled) reporter?.setDocument(documentId);
  }, [enabled, documentId]);
}
