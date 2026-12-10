import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { isAuthExpiredError } from "@/api/auth";
import { getWorkspaceContent, STALE_LIMIT } from "@/api/workspace-insights";
import { LoadErrorState } from "@/components/load-error-state";
import { Loader } from "@/components/loader";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatRelativeTime } from "@/app/documents/document-list-utils";
import { typeMeta } from "@/app/documents/document-type-meta";
import { formatBytes, formatCount } from "./format";
import {
  DocumentLink,
  EmptyNote,
  RangeData,
  RangeHeader,
  RefreshFailedNote,
  Section,
} from "./insight-parts";
import { rangeForPreset, type RangePreset } from "./presets";
import { Stat } from "./stat";
import { ViewsTrendChart } from "./views-trend-chart";

/**
 * The Content tab: what the workspace holds, what is being created and
 * edited, what has gone stale, and what people talk about in chat. Shares
 * the Overview tab's date range.
 */
export function ContentTab({
  workspaceId,
  preset,
  onPresetChange,
}: {
  workspaceId: string;
  preset: RangePreset;
  onPresetChange: (preset: RangePreset) => void;
}) {
  const { data, error, refetch, isFetching, isPlaceholderData } = useQuery({
    queryKey: ["workspaces", workspaceId, "analytics", "content", preset],
    queryFn: () => getWorkspaceContent(workspaceId, rangeForPreset(preset)),
    retry: false,
    // A range change keeps the last range on screen, picker included, until
    // the new one arrives.
    placeholderData: keepPreviousData,
  });

  if (error && !data) {
    if (isAuthExpiredError(error)) return null;
    return (
      <LoadErrorState
        title="Couldn't load content analytics."
        error={error}
        onRetry={() => void refetch()}
        isRetrying={isFetching}
        noAccessMessage="This workspace doesn't exist, or you no longer have access to it."
      />
    );
  }
  if (!data) return <Loader />;

  return (
    <div className="space-y-6">
      <RangeHeader
        title="Documents"
        preset={preset}
        onPresetChange={onPresetChange}
      />

      {error && (
        <RefreshFailedNote
          onRetry={() => void refetch()}
          isRetrying={isFetching}
        />
      )}

      <RangeData pending={isPlaceholderData}>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Stat label="All documents" value={data.totalDocuments} />
          <Stat label="Created in range" value={data.createdInRange} />
          <Stat label="Edited in range" value={data.editedInRange} />
          <Stat label="Storage used" value={formatBytes(data.storageBytes)} />
        </div>

        <Section title="Created per day">
          <ViewsTrendChart
            data={data.createdByDay}
            label="Created"
            emptyText="No documents created in this range."
          />
        </Section>

        <div className="grid gap-6 md:grid-cols-2">
          <Section title="By type">
            {data.byType.length === 0 ? (
              <EmptyNote>No documents yet.</EmptyNote>
            ) : (
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Type</TableHead>
                      <TableHead className="text-right">Documents</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.byType.map((r) => {
                      const { Icon, color, label } = typeMeta(r.type);
                      return (
                        <TableRow key={r.type}>
                          <TableCell>
                            <span className="flex items-center gap-2">
                              <Icon className={`size-4 shrink-0 ${color}`} />
                              {label}
                            </span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatCount(r.count)}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </Section>

          <Section title="Most discussed in chat">
            {data.mostDiscussed.length === 0 ? (
              <EmptyNote>
                No documents were mentioned in chat in this range.
              </EmptyNote>
            ) : (
              <ul className="divide-y rounded-md border">
                {data.mostDiscussed.map((doc) => (
                  <li
                    key={doc.id}
                    className="flex items-center justify-between gap-3 px-4 py-3"
                  >
                    <DocumentLink doc={doc} />
                    <span className="shrink-0 text-sm text-muted-foreground">
                      {doc.mentions === 1
                        ? "1 mention"
                        : `${doc.mentions} mentions`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>

        <Section
          title="Longest without an edit"
          description={`Not edited in the last 90 days, oldest first. Up to ${STALE_LIMIT} shown.`}
        >
          {data.stale.length === 0 ? (
            <EmptyNote>
              Every document was edited in the last 90 days.
            </EmptyNote>
          ) : (
            <ul className="divide-y rounded-md border">
              {data.stale.map((doc) => (
                <li
                  key={doc.id}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                >
                  <DocumentLink doc={doc} />
                  <span className="shrink-0 text-sm text-muted-foreground">
                    {formatRelativeTime(doc.updatedAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </RangeData>
    </div>
  );
}
