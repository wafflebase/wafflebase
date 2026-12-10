import { cn } from "@/lib/utils";

/**
 * The chat channel list's unread mark: something new, with no number. Purely
 * visual — the control that carries it names the state in its own label.
 */
export function UnreadDot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      data-unread-dot=""
      className={cn("size-2 shrink-0 rounded-full bg-foreground", className)}
    />
  );
}
