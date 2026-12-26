import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * Every workspace-settings section's anatomy, so they read as one page:
 * the heading with the section's add action at the end of its row, then
 * the description at full width. On a phone the action used to wrap under
 * the description and float there, apart from the list it adds to; in the
 * heading row it stays put at every width, and the short heading always
 * leaves it room.
 */
export function SettingsSectionHeader({
  title,
  description,
  action,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="space-y-1">
      {/* min-h-9 holds the row at the action's height whether or not one
          shows, so sections with and without an action space alike. */}
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{title}</h2>
        {action}
      </div>
      {/* The page is wide for its tables; prose keeps a reading measure. */}
      {description && (
        <p className="max-w-2xl text-sm text-muted-foreground">{description}</p>
      )}
    </div>
  );
}

/**
 * A section's empty list, shaped like the list it stands in for (a bordered
 * box where the rows would be), so it reads as "nothing here yet" rather
 * than as a caption under the section's add button.
 */
export function SettingsEmptyState({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <p
      className={cn(
        "rounded-md border border-dashed px-4 py-6 text-center text-sm text-muted-foreground",
        className,
      )}
    >
      {children}
    </p>
  );
}
