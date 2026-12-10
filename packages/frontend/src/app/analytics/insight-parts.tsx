import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import type { DocumentType } from "@/types/documents";
import { getDocumentPath } from "@/app/documents/document-list-utils";
import { typeMeta } from "@/app/documents/document-type-meta";
import { DateRangePicker } from "./date-range";
import type { RangePreset } from "./presets";

/*
 * Pieces the workspace Analytics tabs share: a section heading, the dashed
 * "nothing here" note the dashboards already use, and a document's title
 * link.
 */

/** A titled block of a tab, with an optional muted line under the title. */
export function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 space-y-3">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{title}</h2>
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
    <div className="flex items-center justify-between gap-3">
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
        {doc.title || "Untitled"}
      </Link>
    </span>
  );
}
