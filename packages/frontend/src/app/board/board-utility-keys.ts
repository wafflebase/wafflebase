import type { SlidesEditor } from "@wafflebase/slides";
import { matchesAny } from "@wafflebase/core/keymap";
import { BOARD_UTILITY_CHORDS, isTextEntryTarget } from "./board-shortcuts";
import { TIDY_UP_SHORTCUT } from "./board-tidy";

type KeyLike = Pick<
  KeyboardEvent,
  "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"
>;

/**
 * Mod+F. The shared keymap falls back to the physical key, for layouts
 * that do not put F on `f`.
 */
export function isFindChord(e: KeyLike): boolean {
  return matchesAny(e, [BOARD_UTILITY_CHORDS.find]);
}

/**
 * Alt+Shift+T, FigJam's Tidy up. On a Mac, Option turns the produced
 * `key` into a symbol (`ˇ`); the shared keymap matches the physical key.
 */
export function isTidyUpChord(e: KeyLike): boolean {
  return matchesAny(e, [TIDY_UP_SHORTCUT]);
}

export interface BoardUtilityKeyContext {
  editor: Pick<SlidesEditor, "isTextEditing" | "exitTextEditing" | "getSelection"> &
    Partial<Pick<SlidesEditor, "group" | "ungroup" | "bringForward" | "sendBackward">>;
  readOnly: boolean;
  /** Same contract as `BoardToolKeyContext.isBoardTarget`. */
  isBoardTarget: (target: EventTarget | null) => boolean;
  openFind: () => void;
  tidyUp: () => void;
}

/** FigJam's arrange chords, each to the editor action it runs. */
const ARRANGE_CHORDS: ReadonlyArray<
  readonly [string, "group" | "ungroup" | "bringForward" | "sendBackward"]
> = [
  [BOARD_UTILITY_CHORDS.group, "group"],
  [BOARD_UTILITY_CHORDS.ungroup, "ungroup"],
  [BOARD_UTILITY_CHORDS.bringForward, "bringForward"],
  [BOARD_UTILITY_CHORDS.sendBackward, "sendBackward"],
];

/**
 * The board's document-level keydown for its utilities: Mod+F (find on
 * board), Alt+Shift+T (tidy up the selection), and FigJam's arrange
 * chords — Mod+G / Mod+Shift+G group / ungroup, Mod+] / Mod+[ bring
 * forward / send backward. Registered in the capture phase next to
 * `handleBoardToolKey`, and for the same reason it `stopPropagation()`s
 * what it takes: the slides editor ignores `defaultPrevented`.
 *
 * Mod+F replaces the browser's find only when the keystroke belongs to
 * the board — the canvas, its toolbar, its find box, or no focused element.
 * It works on a read-only board and during a sticky edit (which it ends, so
 * the caret does not keep typing behind the find box). Tidy up and the
 * arrange chords need an editable board and no text entry; the arrange
 * chords are claimed even with nothing to act on, so ⌘[ never navigates
 * the tab Back and ⌘G never opens the browser's find-next from the board.
 */
export function handleBoardUtilityKey(
  e: KeyboardEvent,
  ctx: BoardUtilityKeyContext,
): boolean {
  if (e.defaultPrevented) return false;
  if (!ctx.isBoardTarget(e.target)) return false;
  if (isFindChord(e)) {
    e.preventDefault();
    e.stopPropagation();
    if (ctx.editor.isTextEditing()) ctx.editor.exitTextEditing();
    ctx.openFind();
    return true;
  }
  if (isTidyUpChord(e)) {
    if (ctx.readOnly || e.repeat) return false;
    if (isTextEntryTarget(e.target) || ctx.editor.isTextEditing()) return false;
    if (ctx.editor.getSelection().length < 2) return false;
    e.preventDefault();
    e.stopPropagation();
    ctx.tidyUp();
    return true;
  }
  const arrange = ARRANGE_CHORDS.find(([combo]) => matchesAny(e, [combo]));
  if (arrange) {
    if (ctx.readOnly) return false;
    if (isTextEntryTarget(e.target) || ctx.editor.isTextEditing()) return false;
    const action = ctx.editor[arrange[1]];
    if (!action) return false;
    e.preventDefault();
    e.stopPropagation();
    action.call(ctx.editor);
    return true;
  }
  return false;
}
