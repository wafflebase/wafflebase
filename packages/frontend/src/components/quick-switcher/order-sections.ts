import type { SwitcherSection } from "./types";

/**
 * Orders the sources' sections for display: whatever the route is about
 * comes first (chat on a chat route, documents elsewhere), the actions
 * always last. A section with nothing to show and nothing coming drops out;
 * one still loading, or failed, stays.
 */
export function orderSections(
  onChat: boolean,
  chat: SwitcherSection,
  documents: SwitcherSection,
  actions: SwitcherSection,
): SwitcherSection[] {
  const ordered = onChat
    ? [chat, documents, actions]
    : [documents, chat, actions];
  return ordered.filter((s) => s.rows.length > 0 || s.loading || s.error);
}
