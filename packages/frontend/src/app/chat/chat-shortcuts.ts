import type { ShortcutItem } from "@/components/shortcuts-help-dialog";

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
export const CHAT_SHORTCUTS: ReadonlyArray<ShortcutItem> = [
  { category: "Channels", keys: ["Mod+K"], description: "Jump to a channel or person" },
  { category: "Channels", keys: ["Alt+↑", "Alt+↓"], description: "Previous / next channel" },
  { category: "Channels", keys: ["Alt+Shift+↑", "Alt+Shift+↓"], description: "Previous / next unread channel" },
  { category: "Channels", keys: ["Shift+Esc"], description: "Mark every channel read" },

  { category: "Composer", keys: ["Enter"], description: "Send" },
  { category: "Composer", keys: ["Shift+Enter"], description: "New line" },
  { category: "Composer", keys: ["Mod+Enter"], description: "Send, even inside a code block" },
  { category: "Composer", keys: ["@"], description: "Mention someone" },
  { category: "Composer", keys: ["↑"], description: "Edit your last message (in an empty box)" },
  { category: "Composer", keys: ["Mod+Shift+\\"], description: "React to the last message" },
  { category: "Composer", keys: ["Esc"], description: "Mark the channel read" },

  { category: "Formatting", keys: ["Mod+B", "*bold*"], description: "Bold" },
  { category: "Formatting", keys: ["Mod+I", "_italic_"], description: "Italic" },
  { category: "Formatting", keys: ["Mod+Shift+X", "~strike~"], description: "Strikethrough" },
  { category: "Formatting", keys: ["Mod+E", "`code`"], description: "Code" },
  { category: "Formatting", keys: ["```"], description: "Code block (Enter adds a line inside)" },
  { category: "Formatting", keys: ["> quote"], description: "Quote" },
  { category: "Formatting", keys: ["- item", "1. item"], description: "List" },
  { category: "Formatting", keys: ["[label](url)"], description: "Link with a label" },

  { category: "Messages", keys: ["↑", "↓"], description: "Previous / next message" },
  { category: "Messages", keys: ["Home", "End"], description: "First / last message" },
  { category: "Messages", keys: ["Enter"], description: "Open the message's thread" },
  { category: "Messages", keys: ["R"], description: "React to the message" },
  { category: "Messages", keys: ["Esc"], description: "Back to the composer; close a thread" },
  { category: "Messages", keys: ["↑", "Home"], description: "Load older messages (from the oldest loaded)" },
  { category: "Messages", keys: ["E"], description: "Edit your message" },
  { category: "Messages", keys: ["T"], description: "Open the message's thread" },
  { category: "Messages", keys: ["Delete"], description: "Delete your message" },
  { category: "Messages", keys: ["C"], description: "Copy a link to the message" },
  { category: "Messages", keys: ["U", "Alt+click"], description: "Mark unread from the message" },

  { category: "Help", keys: ["Mod+/"], description: "Show keyboard shortcuts" },
];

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
