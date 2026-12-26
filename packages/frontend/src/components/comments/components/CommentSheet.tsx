import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { IconX } from "@tabler/icons-react";

import { Button } from "@/components/ui/button";
import { uiMessages } from "@/components/ui/messages";
import { useKeyboardOffset } from "@/hooks/use-keyboard-offset";

/**
 * How comments on the content are shown on a phone (`usePhoneViewport`), in
 * every editor: the popover's threads, or the composer of a new one, in a
 * sheet on the bottom edge, or on the keyboard while it is up. It is not
 * modal: what is being discussed stays in view above it, and a tap there is
 * the editor's. It scrolls inside past half of what is visible.
 *
 * Portalled to `<body>`, so an editor's positioned or scaled wrapper cannot
 * catch it. `onCover` gets the sheet's top edge, in client px, as it opens
 * and whenever it moves: a host scrolls the anchor out from under it.
 */
export function CommentSheet({
  label,
  onClose,
  onCover,
  children,
}: {
  label: string;
  onClose: () => void;
  onCover?: (top: number) => void;
  children: ReactNode;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const onCoverRef = useRef(onCover);
  useLayoutEffect(() => {
    onCoverRef.current = onCover;
  }, [onCover]);

  // Focus comes to the sheet, not to a field in it, whose focus would raise
  // the keyboard over the content; a composer that took it already keeps it.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const before = document.activeElement;
    if (!box.contains(before)) box.focus({ preventScroll: true });
    return () => {
      if (box.contains(before) || !(before instanceof HTMLElement)) return;
      const now = document.activeElement;
      if (now && now !== document.body && !box.contains(now)) return;
      if (before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  const keyboard = useKeyboardOffset();
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    // `offsetTop` is its resting place, not a frame of its slide in.
    const report = () => onCoverRef.current?.(box.offsetTop);
    report();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(report);
    observer.observe(box);
    return () => observer.disconnect();
  }, [keyboard]);

  return createPortal(
    <div
      ref={boxRef}
      role="dialog"
      tabIndex={-1}
      aria-label={label}
      data-comments-overlay=""
      className="fixed inset-x-0 bottom-(--keyboard-inset) z-50 flex max-h-[50dvh] flex-col rounded-t-xl border-t bg-background pb-(--safe-bottom) text-foreground outline-none shadow-[0_-8px_24px_rgb(0_0_0/0.12)] duration-200 animate-in slide-in-from-bottom in-data-keyboard:max-h-[calc((100dvh-var(--safe-top)-var(--keyboard-inset))*0.6)]"
      >
      <header className="flex shrink-0 items-center justify-between border-b py-0.5 pr-1 pl-4">
        <span className="text-sm font-semibold">{label}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11"
          onClick={onClose}
          aria-label={uiMessages().close}
        >
          <IconX aria-hidden />
        </Button>
      </header>
      <div className="min-h-0 overflow-y-auto overscroll-contain p-4">
        {children}
      </div>
    </div>,
    document.body,
  );
}
