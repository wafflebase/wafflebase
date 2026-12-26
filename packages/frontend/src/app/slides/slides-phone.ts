import { useMemo, useState } from "react";
import { isEmptyPlaceholder, type SlidesDocument } from "@wafflebase/slides";
import { useIsMobile } from "@/hooks/use-mobile";
import { useShortTouchViewport } from "@/lib/breakpoints";

/** Whether a deck gets its phone layout: a phone, held either way up. */
export function usePhoneSlides(): boolean {
  const narrow = useIsMobile();
  const short = useShortTouchViewport();
  return narrow || short;
}

/** Nothing but untouched placeholders: there is a deck to write, not to read. */
export function isBlankDeck(deck: SlidesDocument): boolean {
  return deck.slides.every((slide) => slide.elements.every(isEmptyPlaceholder));
}

/**
 * A phone reads a deck before it edits one: a swipe turns the page, a pinch
 * looks closer, and no tap can move an object. Shared by the toolbar, which
 * has the Edit and Done buttons, and `MobileSlidesView`, which mounts the
 * editor only while `editing`.
 */
export interface SlidesPhoneMode {
  /** False for a visitor who may only read: no Edit button. */
  canEdit: boolean;
  editing: boolean;
  setEditing(editing: boolean): void;
  /** The speaker notes sheet. */
  notesOpen: boolean;
  setNotesOpen(open: boolean): void;
}

export function useSlidesPhoneMode(canEdit: boolean): SlidesPhoneMode {
  const [wantsEdit, setEditing] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const editing = canEdit && wantsEdit;
  return useMemo(
    () => ({ canEdit, editing, setEditing, notesOpen, setNotesOpen }),
    [canEdit, editing, notesOpen],
  );
}
