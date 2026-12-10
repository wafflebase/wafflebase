import { Link } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { isAuthExpiredError } from "@/api/auth";
import {
  getWorkspaceAnalytics,
  type WorkspaceAnalytics,
} from "@/api/workspaces";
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
import { typeMeta } from "@/app/documents/document-type-meta";
import { formatCount } from "./format";
import {
  EmptyNote,
  RangeData,
  RangeHeader,
  RefreshFailedNote,
  Section,
} from "./insight-parts";
import { rangeForPreset, type RangePreset } from "./presets";
import { Stat } from "./stat";
import { SourceTrendChart } from "./views-trend-chart";

/**
 * The Overview tab: how much the workspace is read, by members in the
 * editor and by visitors through share links. The only tab that needs the
 * warehouse, so the only one that says when there is none.
 *
 * `workspaceParam` is the URL's form of the workspace (slug or id): the
 * existing endpoint and the Details links take either.
 */
export function OverviewTab({
  workspaceParam,
  preset,
  onPresetChange,
}: {
  workspaceParam: string;
  preset: RangePreset;
  onPresetChange: (preset: RangePreset) => void;
}) {
  const { data, error, refetch, isFetching, isPlaceholderData } = useQuery({
    queryKey: ["workspaces", workspaceParam, "analytics", preset],
    queryFn: () =>
      getWorkspaceAnalytics(workspaceParam, rangeForPreset(preset)),
    retry: false,
    // A range change keeps the last range on screen, picker included, until
    // the new one arrives.
    placeholderData: keepPreviousData,
  });

  if (error && !data) {
    if (isAuthExpiredError(error)) return null;
    return (
      <LoadErrorState
        title="Couldn't load view analytics."
        error={error}
        onRetry={() => void refetch()}
        isRetrying={isFetching}
        noAccessMessage="This workspace doesn't exist, or you no longer have access to it."
      />
    );
  }
  if (!data) return <Loader />;
  if (!data.enabled) {
    return (
      <p className="text-muted-foreground">
        View counts aren't set up on this server. Realtime, Content and Sharing
        still work — your server admin can turn view counts on.
      </p>
    );
  }

  return (
    <div className="space-y-6">
      {/* The range picker heads what it filters, rather than floating on
          its own above the chart. */}
      <RangeHeader
        title="Views"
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
        <SourceTrendChart data={data.viewsByDayBySource ?? []} />

        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Stat label="Total views" value={data.totalViews} />
          <Stat label="Unique visitors" value={data.uniqueVisitors} />
          <Stat
            label="Member views"
            value={data.bySource?.members?.views ?? 0}
          />
          <Stat
            label="Share link views"
            value={data.bySource?.shareLinks?.views ?? 0}
          />
        </div>

        <MostViewed data={data} workspaceParam={workspaceParam} />

        <div className="grid gap-6 md:grid-cols-2">
          <ByDocType rows={data.byDocType ?? []} />
          <Audience audience={data.audience} />
        </div>
      </RangeData>
    </div>
  );
}

function MostViewed({
  data,
  workspaceParam,
}: {
  data: WorkspaceAnalytics;
  workspaceParam: string;
}) {
  return (
    <Section title="Most viewed documents">
      {data.byDocument.length === 0 ? (
        <EmptyNote>No views yet.</EmptyNote>
      ) : (
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Document</TableHead>
                <TableHead className="text-right">Views</TableHead>
                <TableHead className="text-right">Unique</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.byDocument.map((r) => (
                <TableRow key={r.documentId}>
                  <TableCell className="w-full max-w-0">
                    <div className="truncate" title={r.title || "Untitled"}>
                      {r.title || "Untitled"}
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(r.views)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(r.uniqueVisitors)}
                  </TableCell>
                  <TableCell className="text-right">
                    {/* The detail dashboard is manager-gated (workspace owner
                        or document author), while this list is member-gated —
                        linking a row the caller cannot manage would 403. */}
                    {r.canManage && (
                      <Link
                        className="text-primary hover:underline"
                        to={`/w/${workspaceParam}/analytics/${r.documentId}`}
                        aria-label={`View analytics for ${r.title || "Untitled"}`}
                      >
                        Details
                      </Link>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Section>
  );
}

function ByDocType({ rows }: { rows: WorkspaceAnalytics["byDocType"] }) {
  return (
    <Section title="By type">
      {rows.length === 0 ? (
        <EmptyNote>No views yet.</EmptyNote>
      ) : (
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Type</TableHead>
                <TableHead className="text-right">Views</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const { Icon, color, label } = typeMeta(r.key);
                return (
                  <TableRow key={r.key}>
                    <TableCell>
                      <span className="flex items-center gap-2">
                        <Icon className={`size-4 shrink-0 ${color}`} />
                        {label}
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCount(r.views)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </Section>
  );
}

/** Who opened share links: signed in or not, and in which browser. */
function Audience({
  audience,
}: {
  audience: WorkspaceAnalytics["audience"] | undefined;
}) {
  const signedIn = audience?.signedIn ?? 0;
  const anonymous = audience?.anonymous ?? 0;
  const browsers = audience?.byBrowser ?? [];
  return (
    <Section title="Audience">
      <div className="space-y-4 rounded-lg border p-4 text-sm">
        <p className="text-muted-foreground">
          Share link views, by who opened them
        </p>
        <dl className="grid grid-cols-2 gap-4">
          <div>
            <dt className="text-muted-foreground">Signed in</dt>
            <dd className="text-2xl font-semibold">{signedIn}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Anonymous</dt>
            <dd className="text-2xl font-semibold">{anonymous}</dd>
          </div>
        </dl>
        {browsers.length > 0 && (
          <div className="space-y-1">
            <p className="text-muted-foreground">By browser</p>
            <ul className="divide-y">
              {browsers.map((b) => (
                <li key={b.key} className="flex justify-between gap-3 py-1.5">
                  <span className="truncate">{b.key || "Other"}</span>
                  <span className="tabular-nums">{b.views}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Section>
  );
}
