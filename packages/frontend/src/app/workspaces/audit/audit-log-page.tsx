import { useId, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Download } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadErrorState } from "@/components/load-error-state";
import {
  exportAuditLog,
  fetchAuditActors,
  fetchAuditLog,
  type AuditActor,
  type AuditEvent,
  type AuditFilter,
  type AuditLogPage as LogPage,
} from "@/api/audit-log";
import { isAuthExpiredError } from "@/api/auth";
import { clickDownload } from "@/api/download-file";
import { HttpError, userFacingError } from "@/api/http-error";
import { fetchWorkspace, type WorkspaceDetail } from "@/api/workspaces";
import { intlLocale } from "@/lib/i18n/format";
import { SettingsEmptyState } from "../settings-section";
import {
  AUDIT_FILTER_GROUPS,
  actionLabel,
  actorLabel,
  actorOption,
  dayRange,
  eventDetails,
  viaLabel,
} from "./audit-copy";
import {
  AUDIT_LOG_SECTION_ID,
  auditLogQueryKey,
} from "./audit-paths";
import { auditMessages } from "./messages";

/** The select's "no filter" value: Radix does not allow an empty one. */
const ALL = "all";
const NO_FILTERS = { action: ALL, actor: ALL, from: "", to: "" };

/**
 * `/w/:workspaceId/settings/audit-log`: who changed access and documents
 * (docs/design/audit-log.md). A page of its own, like a webhook's: a log with
 * filters does not fit in a settings section. Owners only: the server refuses
 * a member, which lands on the no-access state.
 */
export default function AuditLogPage() {
  const { workspaceId: workspaceRef } = useParams<{ workspaceId: string }>();
  const t = auditMessages();
  const [filters, setFilters] = useState(NO_FILTERS);
  const filtered = Object.entries(NO_FILTERS).some(
    ([key, value]) => filters[key as keyof typeof NO_FILTERS] !== value,
  );
  const filter: AuditFilter = {
    action: filters.action === ALL ? undefined : filters.action,
    actorId: filters.actor === ALL ? undefined : Number(filters.actor),
    ...dayRange(filters.from, filters.to),
  };

  // The route carries a slug; the query keys use the real id.
  const workspaceQuery = useQuery<WorkspaceDetail>({
    queryKey: ["workspaces", workspaceRef],
    queryFn: () => fetchWorkspace(workspaceRef!),
    enabled: !!workspaceRef,
  });
  const workspaceId = workspaceQuery.data?.id;

  const actorsQuery = useQuery<AuditActor[]>({
    queryKey: [...auditLogQueryKey(workspaceId), "actors"],
    queryFn: () => fetchAuditActors(workspaceId!),
    enabled: !!workspaceId,
  });
  const logQuery = useInfiniteQuery<LogPage>({
    queryKey: [...auditLogQueryKey(workspaceId), "events", filter],
    queryFn: ({ pageParam }) =>
      fetchAuditLog(workspaceId!, filter, pageParam as string | null),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: !!workspaceId,
  });

  const downloadMutation = useMutation({
    mutationFn: () => exportAuditLog(workspaceId!, filter),
    onSuccess: ({ blob, truncated }) => {
      const url = URL.createObjectURL(blob);
      clickDownload(url, `${workspaceQuery.data?.slug}-audit-log.csv`);
      // Not at once: the browser reads the URL after the click returns.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      if (truncated) toast.warning(t.truncated);
    },
    onError: (error) => {
      if (isAuthExpiredError(error)) return;
      toast.error(userFacingError(error, t.downloadFailed));
    },
  });

  // Only what ends the page: a failed filter change or "Load more" keeps the
  // filters on screen and says so where the rows would be.
  const refused = isAccessError(logQuery.error);
  const lostWorkspace =
    workspaceQuery.isError &&
    (!workspaceQuery.data || isAccessError(workspaceQuery.error));
  const failed = lostWorkspace
    ? workspaceQuery
    : refused
      ? logQuery
      : null;
  if (failed) {
    if (isAuthExpiredError(failed.error)) return null;
    return (
      <LoadErrorState
        title={t.loadFailed}
        error={failed.error}
        onRetry={() => void failed.refetch()}
        isRetrying={failed.isFetching}
        noAccessMessage={t.noAccess}
      />
    );
  }

  const events = logQuery.data?.pages.flatMap((page) => page.events) ?? [];

  return (
    <div className="max-w-4xl space-y-6 p-4 lg:p-6">
      <div className="space-y-3">
        <Link
          to={`/w/${encodeURIComponent(workspaceRef ?? "")}/settings#${AUDIT_LOG_SECTION_ID}`}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground pointer-coarse:min-h-11"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          {t.back}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold">{t.title}</h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              {t.description}
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="flex shrink-0 items-center gap-2"
            disabled={
              !workspaceId || events.length === 0 || downloadMutation.isPending
            }
            onClick={() => downloadMutation.mutate()}
          >
            <Download className="h-4 w-4" aria-hidden />
            {downloadMutation.isPending ? t.downloading : t.download}
          </Button>
        </div>
      </div>

      <Filters
        value={filters}
        actors={actorsQuery.data ?? []}
        onChange={(change) => setFilters((prev) => ({ ...prev, ...change }))}
      />

      {logQuery.isError && !logQuery.data ? (
        <p role="alert" className="text-sm text-muted-foreground">
          {t.loadFailed}{" "}
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0"
            disabled={logQuery.isFetching}
            onClick={() => void logQuery.refetch()}
          >
            {t.tryAgain}
          </Button>
        </p>
      ) : !logQuery.data ? (
        <div className="space-y-3 rounded-md border p-4" aria-busy>
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-4 w-3/5" />
        </div>
      ) : events.length === 0 ? (
        <div className="space-y-3">
          <SettingsEmptyState>{filtered ? t.noMatch : t.empty}</SettingsEmptyState>
          {filtered && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setFilters(NO_FILTERS)}
            >
              {t.clearFilters}
            </Button>
          )}
        </div>
      ) : (
        <EventList events={events} />
      )}

      {logQuery.hasNextPage && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            disabled={logQuery.isFetchingNextPage}
            onClick={() => void logQuery.fetchNextPage()}
          >
            {logQuery.isFetchingNextPage ? t.loading : t.loadMore}
          </Button>
          {logQuery.isFetchNextPageError && (
            <p role="alert" className="text-sm text-muted-foreground">
              {t.loadFailed}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** The caller may not see it (any more), whatever is still cached. */
function isAccessError(error: unknown): boolean {
  return error instanceof HttpError && [403, 404].includes(error.status);
}

type FilterValues = typeof NO_FILTERS;

function Filters({
  value,
  actors,
  onChange,
}: {
  value: FilterValues;
  actors: AuditActor[];
  onChange: (change: Partial<FilterValues>) => void;
}) {
  const id = useId();
  const messages = auditMessages();
  const t = messages.filters;
  return (
    <div
      role="group"
      aria-label={t.label}
      className="grid grid-cols-2 gap-3 lg:grid-cols-4"
    >
      <Field id={`${id}-action`} label={t.action} wide>
        <Select
          value={value.action}
          onValueChange={(action) => onChange({ action })}
        >
          <SelectTrigger id={`${id}-action`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t.allActions}</SelectItem>
            {AUDIT_FILTER_GROUPS.map(({ group, actions }) => (
              <SelectGroup key={group}>
                <SelectLabel>{messages.groups[group]}</SelectLabel>
                <SelectItem value={group}>
                  {t.groupAll(messages.groups[group])}
                </SelectItem>
                {actions.map((action) => (
                  <SelectItem key={action} value={action}>
                    {actionLabel(action)}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id={`${id}-actor`} label={t.actor} wide>
        <Select
          value={value.actor}
          onValueChange={(actor) => onChange({ actor })}
        >
          <SelectTrigger id={`${id}-actor`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t.allActors}</SelectItem>
            {actors.map((actor) => (
              <SelectItem key={actor.id} value={String(actor.id)}>
                {actorOption(actor, actors)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id={`${id}-from`} label={t.from}>
        <Input
          id={`${id}-from`}
          type="date"
          value={value.from}
          max={value.to || undefined}
          onChange={(e) => onChange({ from: e.target.value })}
        />
      </Field>
      <Field id={`${id}-to`} label={t.to}>
        <Input
          id={`${id}-to`}
          type="date"
          value={value.to}
          min={value.from || undefined}
          onChange={(e) => onChange({ to: e.target.value })}
        />
      </Field>
    </div>
  );
}

/** A labelled filter; `wide` ones take a row of their own on a phone. */
function Field({
  id,
  label,
  wide,
  children,
}: {
  id: string;
  label: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={
        wide
          ? "col-span-2 min-w-0 space-y-1.5 sm:col-span-1"
          : "min-w-0 space-y-1.5"
      }
    >
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

const ROW_COLUMNS = "lg:grid-cols-[minmax(0,1fr)_12rem_11rem]";

/**
 * Three columns; below `lg` each row stacks into a card. Not at `sm` or `md`:
 * the sidebar is beside the page from there, and takes the first column's room.
 */
function EventList({ events }: { events: AuditEvent[] }) {
  const t = auditMessages();
  return (
    <div className="rounded-md border">
      <div
        className={`hidden gap-4 border-b px-4 py-2 text-xs font-medium text-muted-foreground lg:grid ${ROW_COLUMNS}`}
        aria-hidden
      >
        <span>{t.columns.event}</span>
        <span>{t.columns.actor}</span>
        <span>{t.columns.when}</span>
      </div>
      <ul aria-label={t.title} className="divide-y">
        {events.map((event) => (
          <EventRow key={event.id} event={event} />
        ))}
      </ul>
    </div>
  );
}

function EventRow({ event }: { event: AuditEvent }) {
  const details = eventDetails(event);
  const via = viaLabel(event.via);
  return (
    <li className={`grid gap-x-4 gap-y-1 px-4 py-3 text-sm ${ROW_COLUMNS}`}>
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <p>
          <span className="font-medium">{actionLabel(event.action)}</span>
          {event.target.name && (
            <>
              <span aria-hidden> · </span>
              <span>{event.target.name}</span>
            </>
          )}
        </p>
        {details.length > 0 && (
          <p className="text-muted-foreground">{details.join(" · ")}</p>
        )}
      </div>
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <p>{actorLabel(event.actor)}</p>
        {/* Two people can share a name; the address tells them apart. */}
        {event.actor?.email && (
          <p className="text-xs text-muted-foreground">{event.actor.email}</p>
        )}
        {via && <p className="text-xs text-muted-foreground">{via}</p>}
      </div>
      <time
        dateTime={event.createdAt}
        className="text-xs text-muted-foreground tabular-nums lg:text-sm"
      >
        {new Date(event.createdAt).toLocaleString(intlLocale(), {
          dateStyle: "medium",
          timeStyle: "short",
        })}
      </time>
    </li>
  );
}
