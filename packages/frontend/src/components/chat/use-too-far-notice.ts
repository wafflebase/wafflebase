import { useEffect, useRef } from "react";
import { toast } from "sonner";

/** Said when a linked reply lies beyond what opening a thread reads back. */
export const REPLY_TOO_FAR =
  "That reply is too far back in this thread to open directly.";

/**
 * Tell the reader, once, that a linked reply could not be reached: the
 * thread read back `THREAD_TARGET_PAGES` pages towards it and stopped, so it
 * opens at its newest replies instead.
 */
export function useTooFarNotice(tooFar: boolean): void {
  const told = useRef(false);
  useEffect(() => {
    if (!tooFar || told.current) return;
    told.current = true;
    toast(REPLY_TOO_FAR);
  }, [tooFar]);
}
