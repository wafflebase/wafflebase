import { useRef, type HTMLAttributes, type SyntheticEvent } from "react";
import { useCoarsePointer } from "@/hooks/use-coarse-pointer";
import { useLongPress } from "@/hooks/use-long-press";
import { ROW_FOCUS_ATTR } from "./use-focus-recovery";

/** The pointer and drag handlers a row carries, shared with the grid cards. */
export type RowInteractions = Pick<
  HTMLAttributes<HTMLElement>,
  "onClick" | "onDragStart" | "onDragOver" | "onDragLeave" | "onDrop"
> & {
  draggable?: boolean;
  /** A press-and-hold, or a mouse right-click, on the row. */
  onLongPress?: () => void;
};

/**
 * The controls inside a row that keep a hold to themselves: the "…"
 * trigger, the checkbox, a discussion chip (a link). The title is the
 * exception, a folder's title being a button that spans most of its card.
 */
const ownsHold = (e: SyntheticEvent) => {
  const el = e.target as Element;
  return (
    !!el.closest?.("a, button, input, [role=checkbox]") &&
    !el.closest(`[${ROW_FOCUS_ATTR}]`)
  );
};

/**
 * `RowInteractions` as the props of the row or card element.
 *
 * On a touch screen the row is not an HTML5 drag source: a held finger
 * would start the browser's drag lift, which fights the hold that opens
 * the row menu (and its "Move to" is how a phone moves documents anyway).
 *
 * A hold that starts on one of the row's own controls is that control's:
 * the hook sees neither its start nor its end, so it neither opens the row
 * menu nor swallows the control's tap.
 */
export function useRowInteractionProps({
  onLongPress,
  draggable,
  ...rest
}: RowInteractions): HTMLAttributes<HTMLElement> & { draggable?: boolean } {
  const coarse = useCoarsePointer();
  const hold = useLongPress(() => onLongPress?.(), !!onLongPress);
  const onControl = useRef(false);
  return {
    ...rest,
    draggable: draggable && !coarse,
    ...hold,
    onTouchStart: (e) => {
      onControl.current = ownsHold(e);
      if (!onControl.current) hold.onTouchStart?.(e);
      // A second finger on a control: the first one's hold is a two-finger
      // gesture now, not a press-and-hold of the row.
      else if (e.touches.length > 1) hold.onTouchCancel?.();
    },
    onTouchEnd: (e) => {
      if (!onControl.current) hold.onTouchEnd?.(e);
    },
    onClickCapture: (e) => {
      if (!onControl.current) hold.onClickCapture?.(e);
    },
    onContextMenu: (e) => {
      if (!ownsHold(e)) hold.onContextMenu?.(e);
    },
  };
}
