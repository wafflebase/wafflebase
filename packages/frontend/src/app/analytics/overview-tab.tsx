import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";

import {
  getWorkspaceAnalytics,
  type WorkspaceAnalytics,
} from "@/api/workspaces";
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
import { EmptyNote, RangeHeader, Section } from "./insight-parts";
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
  const { data, isLoading, error } = useQuery({
    queryKey: ["workspaces", workspaceParam, "analytics", preset],
    queryFn: () => getWorkspaceAnalytics(workspaceParam, rangeForPreset(preset)),
    retry: false,
  });

  if (isLoading) return <Loader />;
  if (error) return <p>Couldn't load analytics.</p>;
  if (!data) return null;
  if (!data.enabled) {
    return (
      <p className="text-muted-foreground">
        View analytics is not enabled for this deployment. Start the local
        stack with <code>docker compose --profile analytics up -d</code> and
        set the <code>WAFFLEBASE_KAFKA_ADDRESSES</code> /{" "}
        <code>WAFFLEBASE_STARROCKS_DSN</code> backend env vars.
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

      <SourceTrendChart data={data.viewsByDayBySource ?? []} />

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Stat label="Total views" value={data.totalViews} />
        <Stat label="Unique visitors" value={data.uniqueVisitors} />
        <Stat label="Member views" value={data.bySource?.members.views ?? 0} />
        <Stat
          label="Share link views"
          value={data.bySource?.shareLinks.views ?? 0}
        />
      </div>

      <MostViewed data={data} workspaceParam={workspaceParam} />

      <div className="grid gap-6 md:grid-cols-2">
        <ByDocType rows={data.byDocType ?? []} />
        <Audience audience={data.audience} />
      </div>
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
                  <TableCell className="max-w-48 truncate sm:max-w-none">
                    {r.title || r.documentId}
                  </TableCell>
                  <TableCell className="text-right">{r.views}</TableCell>
                  <TableCell className="text-right">
                    {r.uniqueVisitors}
                  </TableCell>
                  <TableCell className="text-right">
                    {/* The detail dashboard is manager-gated (workspace owner
                        or document author), while this list is member-gated —
                        linking a row the caller cannot manage would 403. */}
                    {r.canManage && (
                      <Link
                        className="text-primary hover:underline"
                        to={`/w/${workspaceParam}/analytics/${r.documentId}`}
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
    <Section title="By document type">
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
                    <TableCell className="text-right">{r.views}</TableCell>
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
        <p className="text-muted-foreground">Share link views, by who opened them</p>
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
