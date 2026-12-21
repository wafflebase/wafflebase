import type { ReactNode } from "react";

/**
 * The quick switcher's source contract (docs/design/quick-switcher.md).
 * One dialog renders sections; each section comes from a source hook, so a
 * new kind of result (content search, commands) is one more source.
 */

/** One option in the switcher's listbox. */
export interface SwitcherRow {
  /** Unique across every section; also the option's DOM id suffix. */
  key: string;
  /** The row's accessible name, and what matching reads. */
  label: string;
  /** The row's content inside the option: icon, label, trailing marks. */
  render: () => ReactNode;
  /**
   * Called after the dialog has closed itself: navigate, open a DM, … A
   * source never closes the dialog.
   */
  onPick: () => void;
  /** Action rows read muted until they are the active row. */
  muted?: boolean;
}

/** A source's contribution: one group of rows under an optional heading. */
export interface SwitcherSection {
  /** Stable id: "chat" | "documents" | "actions" (or a future source's). */
  id: string;
  /** Shown above the group and names it for assistive tech; none for actions. */
  heading?: string;
  rows: SwitcherRow[];
  /** Results are on their way; the section keeps its slot meanwhile. */
  loading?: boolean;
  /**
   * The section's results failed to arrive: the dialog says so instead of
   * reading the missing rows as "nothing matches".
   */
  error?: string;
  /** Asks again after an `error`; the dialog offers it beside the message. */
  onRetry?: () => void;
}

/** What every source is given on each render. */
export interface SwitcherContext {
  /** The workspace's id (UUID), for API calls. */
  workspaceId: string;
  /** The route's workspace segment (slug or id), for building paths. */
  workspaceRef: string;
  /** The raw input, untrimmed. */
  query: string;
  /** Sources fetch only while the switcher is open. */
  open: boolean;
  /** The chat channel the route shows, else null. */
  activeChannelId: string | null;
  /**
   * Whether the workspace has chat on (it is opt-in). Off, the switcher
   * lists no channels or people and offers no message search.
   */
  chatEnabled: boolean;
}

/** A source is a hook: its data comes from React Query. */
export type SwitcherSource = (ctx: SwitcherContext) => SwitcherSection;
