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
import { analyticsMessages } from "./messages";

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
  const m = analyticsMessages();
  const t = m.content;

  if (error && !data) {
    if (isAuthExpiredError(error)) return null;
    return (
      <LoadErrorState
        title={t.loadFailed}
        error={error}
        onRetry={() => void refetch()}
        isRetrying={isFetching}
        noAccessMessage={m.noAccess}
      />
    );
  }
  if (!data) return <Loader />;

  return (
    <div className="space-y-6">
      <RangeHeader
        title={t.documents}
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
          <Stat label={t.allDocuments} value={data.totalDocuments} />
          <Stat label={t.createdInRange} value={data.createdInRange} />
          <Stat label={t.editedInRange} value={data.editedInRange} />
          <Stat label={t.storageUsed} value={formatBytes(data.storageBytes)} />
        </div>

        <Section title={t.createdPerDay}>
          <ViewsTrendChart
            data={data.createdByDay}
            label={t.created}
            emptyText={t.noneCreated}
          />
        </Section>

        <div className="grid gap-6 md:grid-cols-2">
          <Section title={t.byType}>
            {data.byType.length === 0 ? (
              <EmptyNote>{t.noDocuments}</EmptyNote>
            ) : (
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{m.columns.type}</TableHead>
                      <TableHead className="text-right">
                        {m.columns.documents}
                      </TableHead>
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

          <Section title={t.mostDiscussed}>
            {data.mostDiscussed.length === 0 ? (
              <EmptyNote>{t.noneDiscussed}</EmptyNote>
            ) : (
              <ul className="divide-y rounded-md border">
                {data.mostDiscussed.map((doc) => (
                  <li
                    key={doc.id}
                    className="flex items-center justify-between gap-3 px-4 py-3"
                  >
                    <DocumentLink doc={doc} />
                    <span className="shrink-0 text-sm text-muted-foreground">
                      {t.mentions(doc.mentions)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>

        <Section
          title={t.stale}
          description={t.staleHint(STALE_LIMIT)}
        >
          {data.stale.length === 0 ? (
            <EmptyNote>{t.noneStale}</EmptyNote>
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
