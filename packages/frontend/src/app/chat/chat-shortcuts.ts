import type { ShortcutItem } from "@/components/shortcuts-help-dialog";
import { chatPageMessages } from "./messages";

export type ChatShortcut =
  | "prev"
  | "next"
  | "prev-unread"
  | "next-unread"
  | "switcher"
  | "help"
  | "mark-all-read";

/**
 * The Chat page's own keys, Slack's bindings:
 *
 * - Alt+↑ / Alt+↓ — previous / next channel in sidebar order
 * - Alt+Shift+↑ / Alt+Shift+↓ — previous / next channel with unread
 * - Mod+K — the channel switcher
 * - Mod+/ — the shortcut sheet
 * - Shift+Esc — mark every channel read (after a confirmation)
 *
 * Alt+arrows are taken even from the composer: there they would only jump
 * the caret to a paragraph edge, which Home/End and Mod+arrows also do.
 * Nothing else in the app binds Mod+K outside an editor (the board's link
 * shortcut lives on another route), so the page can own it outright. An
 * event something else already handled, or one inside an IME composition,
 * is left alone.
 */
export function chatShortcut(e: KeyboardEvent): ChatShortcut | null {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return null;
  if (e.altKey && !e.ctrlKey && !e.metaKey) {
    if (e.key === "ArrowUp") return e.shiftKey ? "prev-unread" : "prev";
    if (e.key === "ArrowDown") return e.shiftKey ? "next-unread" : "next";
    return null;
  }
  // `code`, not `key`: a non-Latin layout types something else for K.
  if (
    (e.metaKey || e.ctrlKey) &&
    !e.altKey &&
    !e.shiftKey &&
    (e.code === "KeyK" || e.key.toLowerCase() === "k")
  ) {
    return "switcher";
  }
  if (
    (e.metaKey || e.ctrlKey) &&
    !e.altKey &&
    !e.shiftKey &&
    (e.code === "Slash" || e.key === "/")
  ) {
    return "help";
  }
  if (
    e.key === "Escape" &&
    e.shiftKey &&
    !e.altKey &&
    !e.ctrlKey &&
    !e.metaKey
  ) {
    return "mark-all-read";
  }
  return null;
}

export const CHAT_SHORTCUT_CATEGORIES = [
  "Channels",
  "Composer",
  "Formatting",
  "Messages",
  "Help",
] as const;

/**
 * The Chat page's shortcut sheet (Mod+/): the page's own keys above, the
 * composer's, the markdown it understands (`docs/design/chat-markdown.md`;
 * there is no toolbar, so this is where the syntax is discoverable), and the
 * message log's roving keys (`useRovingMessages`).
 */
type ChatShortcutCategory = (typeof CHAT_SHORTCUT_CATEGORIES)[number];
type ChatShortcutLabel = Exclude<
  keyof ReturnType<typeof chatPageMessages>["shortcuts"],
  "categories"
>;

/** One row of the sheet: its keys, with the label's message id. */
export interface ChatShortcutDef {
  category: ChatShortcutCategory;
  keys: string[];
  description: ChatShortcutLabel;
}

export const CHAT_SHORTCUTS: ReadonlyArray<ChatShortcutDef> = [
  { category: "Channels", keys: ["Mod+K"], description: "jumpTo" },
  { category: "Channels", keys: ["Alt+↑", "Alt+↓"], description: "prevNextChannel" },
  { category: "Channels", keys: ["Alt+Shift+↑", "Alt+Shift+↓"], description: "prevNextUnread" },
  { category: "Channels", keys: ["Shift+Esc"], description: "markAllRead" },

  { category: "Composer", keys: ["Enter"], description: "send" },
  { category: "Composer", keys: ["Shift+Enter"], description: "newLine" },
  { category: "Composer", keys: ["Mod+Enter"], description: "sendInCode" },
  { category: "Composer", keys: ["@"], description: "mention" },
  { category: "Composer", keys: ["↑"], description: "editLast" },
  { category: "Composer", keys: ["Mod+Shift+\\"], description: "reactLast" },
  { category: "Composer", keys: ["Esc"], description: "markChannelRead" },

  { category: "Formatting", keys: ["Mod+B", "*bold*"], description: "bold" },
  { category: "Formatting", keys: ["Mod+I", "_italic_"], description: "italic" },
  { category: "Formatting", keys: ["Mod+Shift+X", "~strike~"], description: "strike" },
  { category: "Formatting", keys: ["Mod+E", "`code`"], description: "code" },
  { category: "Formatting", keys: ["```"], description: "codeBlock" },
  { category: "Formatting", keys: ["> quote"], description: "quote" },
  { category: "Formatting", keys: ["- item", "1. item"], description: "list" },
  { category: "Formatting", keys: ["[label](url)"], description: "link" },

  { category: "Messages", keys: ["↑", "↓"], description: "prevNextMessage" },
  { category: "Messages", keys: ["Home", "End"], description: "firstLastMessage" },
  { category: "Messages", keys: ["Enter"], description: "openThread" },
  { category: "Messages", keys: ["R"], description: "react" },
  { category: "Messages", keys: ["Esc"], description: "backToComposer" },
  { category: "Messages", keys: ["↑", "Home"], description: "loadOlder" },
  { category: "Messages", keys: ["E"], description: "editMessage" },
  { category: "Messages", keys: ["T"], description: "openThread" },
  { category: "Messages", keys: ["Delete"], description: "deleteMessage" },
  { category: "Messages", keys: ["C"], description: "copyLink" },
  { category: "Messages", keys: ["U", "Alt+click"], description: "markUnread" },

  { category: "Help", keys: ["Mod+/"], description: "showShortcuts" },
];

/** The sheet's rows in the UI language, for `ShortcutsHelpDialog`. */
export function chatShortcutItems(): ShortcutItem[] {
  const t = chatPageMessages().shortcuts;
  return CHAT_SHORTCUTS.map((s) => ({
    category: t.categories[s.category],
    keys: s.keys,
    description: t[s.description],
  }));
}

/** The sheet's section order in the UI language. */
export function chatShortcutCategories(): string[] {
  const t = chatPageMessages().shortcuts;
  return CHAT_SHORTCUT_CATEGORIES.map((c) => t.categories[c]);
}

/** "Mod+Shift+K" as the platform writes it: "⌘⇧K" or "Ctrl+Shift+K". */
export function formatChatCombo(combo: string, isMac: boolean): string {
  return combo
    .split("+")
    .map((part) => {
      if (part === "Mod") return isMac ? "⌘" : "Ctrl";
      if (part === "Shift") return isMac ? "⇧" : "Shift";
      if (part === "Alt") return isMac ? "⌥" : "Alt";
      return part;
    })
    .join(isMac ? "" : "+");
}

/**
 * Whether a modal surface (dialog, alert, menu, sheet) is open, in which case
 * the page's channel keys must not move the conversation out from under it.
 * Radix unmounts closed content, so presence in the DOM is the signal.
 */
export function modalSurfaceOpen(doc: Document = document): boolean {
  return !!doc.querySelector(
    '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
  );
}
