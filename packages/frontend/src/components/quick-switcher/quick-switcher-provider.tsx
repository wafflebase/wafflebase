import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useMatch } from "react-router-dom";

import { isModK, modalSurfaceOpen } from "./mod-k";
import { QuickSwitcher } from "./quick-switcher";
import { useActionsSource } from "./sources/actions-source";
import { useChatSource } from "./sources/chat-source";
import { useCommandsSource } from "./sources/commands-source";
import { useDocumentsSource } from "./sources/documents-source";
import { orderSections } from "./order-sections";
import type { SwitcherContext } from "./types";
import {
  QuickSwitcherContext,
  type QuickSwitcherApi,
} from "./use-quick-switcher";

/**
 * The workspace shell's quick switcher (docs/design/quick-switcher.md): owns
 * whether it is open and what is typed, binds Mod+K for the whole shell,
 * runs the sources and renders the one dialog.
 *
 * Without a workspace (a layout route with no `:workspaceId`, or one that
 * has not resolved) it is inert: `useQuickSwitcher()` reads null, nothing
 * listens for Mod+K and no source runs. It stays mounted all the same, so
 * the shell under it keeps its place in the tree when the workspace
 * resolves.
 */
export function QuickSwitcherProvider({
  workspaceId,
  workspaceRef,
  chatEnabled = false,
  children,
}: {
  /** The workspace's id, for API calls; undefined turns the switcher off. */
  workspaceId?: string;
  /** The route's workspace segment, for building paths. */
  workspaceRef?: string;
  /** Whether the workspace has chat on: its channels and message search. */
  chatEnabled?: boolean;
  children: ReactNode;
}) {
  const enabled = !!workspaceId && !!workspaceRef;
  const [opened, setOpened] = useState(false);
  // Losing the workspace (Back to a page without one) closes it for good,
  // rather than leaving it to reopen on the next workspace route.
  if (!enabled && opened) setOpened(false);
  const isOpen = enabled && opened;
  const [query, setQuery] = useState("");
  const restoreFocus = useRef<(() => void) | null>(null);

  // Opening empties the input in the same update, so the last query never
  // flashes or reaches the sources.
  const open = useCallback(() => {
    setQuery("");
    setOpened(true);
  }, []);
  const close = useCallback(() => setOpened(false), []);
  const toggle = useCallback(() => {
    if (isOpen) close();
    else open();
  }, [isOpen, open, close]);

  const registerRestoreFocus = useCallback((fn: () => void) => {
    restoreFocus.current = fn;
    return () => {
      if (restoreFocus.current === fn) restoreFocus.current = null;
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isModK(e)) return;
      // A chat message edit keeps Mod+K from opening it, as it always has;
      // once open (from the sidebar or Jump to), a second Mod+K still closes.
      if (!isOpen && document.querySelector("[data-chat-edit]")) return;
      e.preventDefault();
      if (isOpen) close();
      // Never on top of another dialog, menu or sheet.
      else if (!modalSurfaceOpen()) open();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled, isOpen, open, close]);

  const api = useMemo<QuickSwitcherApi | null>(
    () =>
      enabled ? { isOpen, open, close, toggle, registerRestoreFocus } : null,
    [enabled, isOpen, open, close, toggle, registerRestoreFocus],
  );

  return (
    <QuickSwitcherContext.Provider value={api}>
      {children}
      {workspaceId && workspaceRef && (
        <SwitcherHost
          ctx={{
            workspaceId,
            workspaceRef,
            query,
            open: isOpen,
            activeChannelId: null,
            chatEnabled,
          }}
          onOpenChange={(next) => (next ? open() : close())}
          onQueryChange={setQuery}
          restoreFocus={() => restoreFocus.current?.()}
        />
      )}
    </QuickSwitcherContext.Provider>
  );
}

/** Runs the sources — hooks, so every one on every render — and the dialog. */
function SwitcherHost({
  ctx: base,
  onOpenChange,
  onQueryChange,
  restoreFocus,
}: {
  ctx: SwitcherContext;
  onOpenChange: (open: boolean) => void;
  onQueryChange: (query: string) => void;
  restoreFocus: () => void;
}) {
  const channelMatch = useMatch("/w/:workspaceId/chat/:channelId");
  const chatMatch = useMatch("/w/:workspaceId/chat/*");
  const ctx: SwitcherContext = {
    ...base,
    activeChannelId: channelMatch?.params.channelId ?? null,
  };
  const chat = useChatSource(ctx);
  const documents = useDocumentsSource(ctx);
  const actions = useActionsSource(ctx);
  const commands = useCommandsSource(ctx);
  const sections = orderSections(
    !!chatMatch,
    chat,
    documents,
    actions,
    commands,
  );

  return (
    <QuickSwitcher
      open={ctx.open}
      onOpenChange={onOpenChange}
      query={ctx.query}
      onQueryChange={onQueryChange}
      sections={sections}
      restoreFocus={restoreFocus}
    />
  );
}
