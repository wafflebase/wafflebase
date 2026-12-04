import type { ComponentType, ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * The one empty state for the workspace's lists — documents, Trash and the
 * templates gallery — so an empty list reads the same wherever it shows up:
 * a muted outline icon, a title saying what is empty, a hint saying how it
 * fills, and an optional action. The caller supplies the frame (a table
 * cell, a bordered box), since only it knows what the state stands in for.
 */
export function ListEmptyState({
  icon: Icon,
  title,
  hint,
  action,
  className,
}: {
  icon: ComponentType<{ className?: string }>;
  title: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-1 px-4 py-10 text-center",
        className,
      )}
    >
      <Icon className="mb-1 size-10 stroke-1 text-muted-foreground" />
      <p className="text-sm font-medium">{title}</p>
      {hint && (
        <p className="max-w-sm text-sm text-balance text-muted-foreground">
          {hint}
        </p>
      )}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
