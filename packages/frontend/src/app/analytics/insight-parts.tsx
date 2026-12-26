import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import type { DocumentType } from "@/types/documents";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getDocumentPath } from "@/app/documents/document-list-utils";
import { typeMeta } from "@/app/documents/document-type-meta";
import { DateRangePicker } from "./date-range";
import type { RangePreset } from "./presets";
import { analyticsMessages } from "./messages";

/*
 * Pieces the workspace Analytics tabs share: a section heading, the dashed
 * "nothing here" note the dashboards already use, a document's title link,
 * and the notes for data that is being replaced or failed to refresh.
 */

/**
 * A titled block of a tab, with an optional muted line under the title and
 * optional controls beside it. The title row keeps a button's height either
 * way, so controls that come and go never shift the content below.
 */
export function Section({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 space-y-3">
      <div className="space-y-1">
        {action === undefined ? (
          <h2 className="text-lg font-semibold">{title}</h2>
        ) : (
          <div className="flex min-h-8 items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">{title}</h2>
            {action}
          </div>
        )}
        {description && (
          <p className="text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {children}
    </section>
  );
}

/** A section's heading with the range picker that filters it. */
export function RangeHeader({
  title,
  preset,
  onPresetChange,
}: {
  title: string;
  preset: RangePreset;
  onPresetChange: (preset: RangePreset) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      <DateRangePicker value={preset} onChange={onPresetChange} />
    </div>
  );
}

/** A muted line under a list, e.g. saying the list is capped. */
export function ListNote({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

/** The dashboards' empty note. */
export function EmptyNote({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-md border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

/**
 * The data a range picker filters. While the newly picked range loads, the
 * previous range's numbers stay on screen (`keepPreviousData`); they are
 * dimmed and marked busy so nobody reads them as the new range's.
 */
export function RangeData({
  pending,
  children,
}: {
  pending: boolean;
  children: ReactNode;
}) {
  return (
    <div
      aria-busy={pending}
      className={cn("space-y-6 transition-opacity", pending && "opacity-60")}
    >
      {children}
    </div>
  );
}

/**
 * A background refresh failed but earlier data is on screen: keep it, say
 * so, and offer a retry. Goes away on the next successful fetch.
 */
export function RefreshFailedNote({
  onRetry,
  isRetrying,
  children,
}: {
  onRetry: () => void;
  isRetrying: boolean;
  children?: ReactNode;
}) {
  const t = analyticsMessages();
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground"
    >
      <span>{children ?? t.refreshFailed}</span>
      <Button
        variant="link"
        size="sm"
        className="h-auto p-0 text-xs"
        onClick={onRetry}
        disabled={isRetrying}
      >
        {isRetrying ? t.tryingAgain : t.tryAgain}
      </Button>
    </div>
  );
}

/** A document's type icon and title, linked to its editor. */
export function DocumentLink({
  doc,
}: {
  doc: { id: string; type: string; title: string };
}) {
  const { Icon, color } = typeMeta(doc.type);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Icon className={`size-4 shrink-0 ${color}`} aria-hidden="true" />
      <Link
        to={getDocumentPath({ id: doc.id, type: doc.type as DocumentType })}
        className="truncate hover:underline"
      >
        {doc.title || analyticsMessages().untitled}
      </Link>
    </span>
  );
}
