import type { InsertKind, SlidesEditor } from "@wafflebase/slides";
import {
  isEditableTarget,
  isImeKeyEvent,
  matchesCombo,
} from "@wafflebase/core/keymap";
import type { ShortcutItem } from "@/components/shortcuts-help-dialog";
import { boardShortcutsMessages } from "./shortcuts.messages";
import { TIDY_UP_SHORTCUT } from "./board-tidy";
import { COMMENT_SHORTCUT } from "./rituals/ritual-tool";
import { INK_HINTS } from "./board-ink";
import { LASER_SHORTCUT } from "./board-drawing-extras";

/**
 * What a single-key tool shortcut does: arm an editor insert mode, return
 * to select, or drop a sticky (stickies are board-local, not an
 * `InsertKind` — see `sticky.ts`).
 */
export type BoardTool =
  | { kind: "select" }
  | { kind: "hand" }
  | { kind: "sticky" }
  | { kind: "section" }
  | { kind: "ink"; pen: "marker" | "highlighter" }
  | { kind: "laser" }
  | { kind: "insert"; insert: InsertKind };

/**
 * FigJam's single-key tools, which is what a board user's hands already
 * know: V select, H hand, T text, S sticky, R rectangle, O ellipse,
 * L line, Shift+L arrow, X connector, Shift+S section, M marker,
 * Shift+M highlighter, Shift+E eraser.
 */
const TOOL_KEYS: Readonly<Record<string, BoardTool>> = {
  v: { kind: "select" },
  h: { kind: "hand" },
  t: { kind: "insert", insert: "text" },
  s: { kind: "sticky" },
  r: { kind: "insert", insert: "rect" },
  o: { kind: "insert", insert: "ellipse" },
  l: { kind: "insert", insert: "connector:line" },
  L: { kind: "insert", insert: "connector:arrow" },
  x: { kind: "insert", insert: "connector:elbow" },
  S: { kind: "section" },
  m: { kind: "ink", pen: "marker" },
  M: { kind: "ink", pen: "highlighter" },
  E: { kind: "insert", insert: "eraser" },
  K: { kind: "laser" },
};

/** The shifted tool keys; any other Shift+letter is not a tool. */
const SHIFTED_TOOL_KEYS = new Set(["L", "S", "M", "E", "K"]);

/**
 * The tool a keystroke selects, or `null` when it is not a tool key.
 *
 * Any modifier other than Shift disqualifies it, so `Mod+S` / `Mod+V`
 * keep their meaning, and only Shift+L / Shift+S / Shift+M / Shift+E
 * are shifted tools. The caller owns the context gate (no text edit, no
 * focused field, nothing selected) — see `board-view.tsx`.
 */
export function boardToolForKey(e: {
  key: string;
  code?: string;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
}): BoardTool | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  // The typed letter decides on a Latin layout; on another one (Korean
  // types `ㅅ` on T) the physical key does, as in the shared keymap.
  const letter = /^[a-z]$/i.test(e.key)
    ? e.key
    : /^Key[A-Z]$/.test(e.code ?? "")
      ? e.code!.slice(3)
      : e.key;
  const key = e.shiftKey ? letter.toUpperCase() : letter.toLowerCase();
  if (e.shiftKey && !SHIFTED_TOOL_KEYS.has(key)) return null;
  return TOOL_KEYS[key] ?? null;
}

/**
 * Tool-key combos for the toolbar tooltips and `aria-keyshortcuts`;
 * render them with core's `formatCombo`.
 */
export const TOOL_HINTS = {
  select: "V",
  hand: "H",
  text: "T",
  sticky: "S",
  section: "Shift+S",
  rectangle: "R",
  ellipse: "O",
  line: "L",
  arrow: "Shift+L",
  connector: "X",
} as const;

/** The Shape tool's keys, in the order its tooltip names them. */
export const SHAPE_TOOL_HINTS: readonly string[] = [
  TOOL_HINTS.rectangle,
  TOOL_HINTS.ellipse,
  TOOL_HINTS.line,
  TOOL_HINTS.arrow,
  TOOL_HINTS.connector,
];

/** Shift+0: zoom to 100% (FigJam). */
const ZOOM_ACTUAL = "Shift+0";

/**
 * The board-only chords `board-utility-keys.ts` binds, FigJam's: find,
 * group / ungroup (the slides Mod+Alt+G pair still works too), and
 * bring forward / send backward next to the inherited Mod+↑ / Mod+↓.
 * One table for the handler and the sheet, so they cannot drift.
 */
export const BOARD_UTILITY_CHORDS = {
  find: "Mod+F",
  group: "Mod+G",
  ungroup: "Mod+Shift+G",
  bringForward: "Mod+]",
  sendBackward: "Mod+[",
} as const;

type BoardShortcutCategory = keyof ReturnType<
  typeof boardShortcutsMessages
>["categories"];
type BoardShortcutDescription = keyof ReturnType<
  typeof boardShortcutsMessages
>["descriptions"];

const CATEGORY_ORDER: readonly BoardShortcutCategory[] = [
  "tools",
  "stickies",
  "canvas",
  "selection",
  "clipboard",
  "arrange",
  "text",
  "edit",
  "help",
];

/**
 * The board's shortcut sheet (Mod+/), as ids: category, keys, description.
 *
 * Its own list rather than a filter over the slides catalog: half of that
 * catalog speaks of "the current slide", and the board adds tools and
 * canvas navigation the slides one has no words for. Entries below the
 * Tools / Canvas groups are the slides editor's own key rules, which the
 * board inherits unchanged.
 */
const SHORTCUT_ROWS: ReadonlyArray<
  readonly [BoardShortcutCategory, readonly string[], BoardShortcutDescription]
> = [
  ["tools", [TOOL_HINTS.select, "Esc"], "select"],
  ["tools", [TOOL_HINTS.hand], "hand"],
  ["tools", [TOOL_HINTS.text], "textBox"],
  ["tools", [TOOL_HINTS.sticky], "sticky"],
  ["tools", [TOOL_HINTS.section], "section"],
  ["tools", [TOOL_HINTS.rectangle], "rectangle"],
  ["tools", [TOOL_HINTS.ellipse], "ellipse"],
  ["tools", [TOOL_HINTS.line], "line"],
  ["tools", [TOOL_HINTS.arrow], "arrow"],
  ["tools", [TOOL_HINTS.connector], "connector"],
  ["tools", [COMMENT_SHORTCUT], "comment"],
  ["tools", ["/"], "cursorChat"],
  ["tools", ["E"], "emotes"],
  ["tools", [INK_HINTS.marker], "marker"],
  ["tools", [INK_HINTS.highlighter], "highlighter"],
  ["tools", [INK_HINTS.eraser], "eraser"],
  ["tools", ["Shift"], "straightLine"],
  ["tools", [LASER_SHORTCUT], "laser"],

  ["stickies", ["Mod+Enter"], "addSticky"],
  ["stickies", ["Tab", "Mod+Enter"], "nextSticky"],
  ["stickies", ["Mod+V"], "pasteStickies"],

  ["canvas", ["Space"], "pan"],
  ["canvas", ["Mod"], "zoomHold"],
  ["canvas", ["Shift"], "panSideways"],
  ["canvas", ["Mod+=", "Mod+-"], "zoomInOut"],
  ["canvas", ["Mod+0", "Shift+1"], "zoomFit"],
  ["canvas", ["Shift+2"], "zoomSelection"],
  ["canvas", [ZOOM_ACTUAL], "zoomActual"],
  ["canvas", [BOARD_UTILITY_CHORDS.find], "find"],

  ["selection", ["Mod+A"], "selectAll"],
  ["selection", ["Alt+drag"], "lasso"],
  ["selection", ["Esc"], "finishEditing"],
  ["selection", ["Enter", "F2"], "editSelected"],
  ["selection", ["Delete", "Backspace"], "delete"],
  ["selection", ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"], "nudge"],
  ["selection", ["Alt+ArrowLeft", "Alt+ArrowRight"], "rotate"],
  ["selection", [BOARD_UTILITY_CHORDS.group, "Mod+Alt+G"], "group"],
  ["selection", [BOARD_UTILITY_CHORDS.ungroup, "Mod+Alt+Shift+G"], "ungroup"],

  ["clipboard", ["Mod+C"], "copy"],
  ["clipboard", ["Mod+X"], "cut"],
  ["clipboard", ["Mod+V"], "paste"],
  ["clipboard", ["Mod+D"], "duplicate"],

  [
    "arrange",
    [
      BOARD_UTILITY_CHORDS.bringForward,
      BOARD_UTILITY_CHORDS.sendBackward,
      "Mod+ArrowUp",
      "Mod+ArrowDown",
    ],
    "forwardBackward",
  ],
  ["arrange", ["Mod+Shift+ArrowUp", "Mod+Shift+ArrowDown"], "frontBack"],
  ["arrange", [TIDY_UP_SHORTCUT], "tidyUp"],

  ["text", ["Mod+B"], "bold"],
  ["text", ["Mod+I"], "italic"],
  ["text", ["Mod+U"], "underline"],
  ["text", ["Mod+K"], "insertLink"],

  ["edit", ["Mod+Z"], "undo"],
  ["edit", ["Mod+Shift+Z", "Mod+Y"], "redo"],

  ["help", ["Mod+/"], "showShortcuts"],
];

/** The shortcut sheet's category headings, in display order. */
export function boardShortcutCategories(): string[] {
  const { categories } = boardShortcutsMessages();
  return CATEGORY_ORDER.map((id) => categories[id]);
}

/** The shortcut sheet's rows, labelled in the UI language. */
export function boardShortcuts(): ShortcutItem[] {
  const { categories, descriptions } = boardShortcutsMessages();
  return SHORTCUT_ROWS.map(([category, keys, description]) => ({
    category: categories[category],
    keys,
    description: descriptions[description],
  }));
}

/**
 * Whether a keystroke aimed at `target` belongs to that element rather
 * than to the board's tool keys: a text field, an open menu (whose
 * letters drive type-ahead), or a dialog — a letter typed over a modal,
 * a confirm included, must not mutate the board behind it.
 *
 * Deliberately narrower than `is-editable-target.ts`, which also claims
 * a focused button so Space re-activates it. A letter does nothing to a
 * button, and focus stays on a toolbar toggle after it is clicked — so
 * honouring buttons here would make V / T / S dead right after the user
 * touched the toolbar.
 */
export function isTextEntryTarget(target: EventTarget | null): boolean {
  if (isEditableTarget(target)) return true;
  if (!(target instanceof Element)) return false;
  return (
    target.closest(
      '[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]',
    ) !== null
  );
}

/** What {@link handleBoardToolKey} needs from the board. */
export interface BoardToolKeyContext {
  editor: Pick<
    SlidesEditor,
    "isTextEditing" | "isCropping" | "getSelection" | "setInsertMode"
  >;
  readOnly: boolean;
  fit: () => void;
  /** Frame the current selection (Shift+2); a no-op with nothing selected. */
  fitSelection: () => void;
  /** Zoom to 100% about the host centre (Shift+0). Omitted: no such key. */
  zoomActual?: () => void;
  /**
   * Whether a printable key would start typing into the selection — the
   * slides editor's type-to-edit, which fires on exactly one selected
   * text-bearing element (a sticky, a shape, a text box). Tool keys stand
   * down only then, so with an image, a connector or several elements
   * selected V / T / S still switch tools (FigJam). Omitted: any
   * selection stands the tools down.
   */
  selectionTakesTyping?: () => boolean;
  /** Arm or disarm the hand (drag-to-pan) tool. */
  setHand: (on: boolean) => void;
  dropSticky: () => void;
  /** Arm or disarm the section tool (Shift+S). Omitted: no section tool. */
  setSection?: (on: boolean) => void;
  /** Pick a pen and arm freehand drawing (`board-ink.ts` `armInkPen`). */
  armInk?: (pen: "marker" | "highlighter") => void;
  /** Arm or disarm the laser pointer (Shift+K). Omitted: no laser. */
  setLaser?: (on: boolean) => void;
  /** Disarm lasso select (V and Esc return to the plain Select tool). */
  setLasso?: (on: boolean) => void;
  /**
   * Whether the keystroke's target belongs to the board: its canvas,
   * toolbar, or no focused element at all (`document.body`). The handler
   * is document-level, so without this a letter typed while focus sits in
   * sibling chrome — the history panel, the sidebar, a header button —
   * would change the board.
   */
  isBoardTarget: (target: EventTarget | null) => boolean;
}

/**
 * Whether a keystroke is the bare Shift+digit view shortcut `digit`.
 * Matched on `code`: the produced `key` is `!` / `@` on US layouts and
 * something else elsewhere.
 */
function isShiftDigit(e: KeyboardEvent, digit: 1 | 2): boolean {
  return matchesCombo(e, { key: String(digit), shift: true });
}

/**
 * The board's document-level keydown for single-key tools and view
 * shortcuts (Shift+1 fit, Shift+2 zoom to selection). The zoom chords
 * (`Mod+=` / `Mod+-` / `Mod+0`) are not here: they are the shared kit's
 * route-wide `useZoomShortcuts`, so they also work from a sticky being
 * edited, the header or a side panel, as in every other document type.
 * Returns whether it handled the key.
 *
 * Registered in the CAPTURE phase by `BoardView`, ahead of the slides
 * editor's bubble-phase key rules: otherwise type-to-edit claims Shift+1 /
 * Shift+2 on a selected sticky and types `!` / `@` into it instead of
 * zooming. Letters still reach type-to-edit, because tools stand down
 * whenever something is selected.
 *
 * The gates, in order: a key someone else already took, a keystroke
 * aimed outside the board, one meant for a field / menu / dialog
 * ({@link isTextEntryTarget}), and a live text edit all pass through.
 * View shortcuts work read-only and with a selection. Tools
 * ignore auto-repeat and need an editable board with nothing selected
 * (a read-only board pans on a plain drag already):
 * with a selection, a printable key is the slides editor's type-to-edit
 * (Google Slides parity), which must keep winning on a selected sticky.
 */
/**
 * Claim a key the board acted on. `stopPropagation` as well as
 * `preventDefault`: the editor's bubble-phase type-to-edit rule does not
 * check `defaultPrevented`, so without it a Shift+2 on a selected sticky
 * would zoom AND start an edit seeded with `@`.
 */
function consume(e: KeyboardEvent): void {
  e.preventDefault();
  e.stopPropagation();
}

export function handleBoardToolKey(e: KeyboardEvent, ctx: BoardToolKeyContext): boolean {
  if (e.defaultPrevented) return false;
  if (!ctx.isBoardTarget(e.target)) return false;
  if (isTextEntryTarget(e.target) || ctx.editor.isTextEditing()) return false;
  // An image crop owns the keyboard (Enter commits, Esc cancels); moving
  // the viewport under it is not something it expects.
  if (ctx.editor.isCropping()) return false;
  if (e.repeat || isImeKeyEvent(e)) return false;
  if (isShiftDigit(e, 1)) {
    consume(e);
    ctx.fit();
    return true;
  }
  if (isShiftDigit(e, 2)) {
    consume(e);
    ctx.fitSelection();
    return true;
  }
  if (ctx.zoomActual && matchesCombo(e, { key: "0", shift: true })) {
    consume(e);
    ctx.zoomActual();
    return true;
  }
  // Esc returns to Select (the shortcut sheet says so) from the hand
  // as from any insert tool. Not consumed: the editor still runs its own
  // Esc (clear the insert mode, deselect).
  if (e.key === "Escape") {
    ctx.setHand(false);
    ctx.setSection?.(false);
    ctx.setLaser?.(false);
    ctx.setLasso?.(false);
    return false;
  }
  if (ctx.readOnly) return false;
  const selected = ctx.editor.getSelection().length > 0;
  if (selected && (ctx.selectionTakesTyping?.() ?? true)) return false;
  const tool = boardToolForKey(e);
  if (!tool) return false;
  consume(e);
  if (tool.kind === "hand") {
    ctx.setHand(true);
    return true;
  }
  ctx.setHand(false);
  ctx.setSection?.(tool.kind === "section");
  ctx.setLaser?.(tool.kind === "laser");
  if (tool.kind === "select") ctx.setLasso?.(false);
  if (tool.kind === "laser") return true;
  if (tool.kind === "section") ctx.editor.setInsertMode(null);
  else if (tool.kind === "select") ctx.editor.setInsertMode(null);
  else if (tool.kind === "sticky") ctx.dropSticky();
  else if (tool.kind === "ink") ctx.armInk?.(tool.pen);
  else ctx.editor.setInsertMode(tool.insert);
  return true;
}
