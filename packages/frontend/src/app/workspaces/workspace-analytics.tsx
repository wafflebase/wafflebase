import { useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";

import { fetchMe, isAuthExpiredError } from "@/api/auth";
import { HttpError } from "@/api/http-error";
import { fetchWorkspaces, type Workspace } from "@/api/workspaces";
import { useWorkspaceMembersQuery } from "@/components/comments/use-workspace-members";
import { LoadErrorState } from "@/components/load-error-state";
import { Loader } from "@/components/loader";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ContentTab } from "@/app/analytics/content-tab";
import { OverviewTab } from "@/app/analytics/overview-tab";
import { DEFAULT_PRESET, type RangePreset } from "@/app/analytics/presets";
import { RealtimeTab } from "@/app/analytics/realtime-tab";
import { SharingTab } from "@/app/analytics/sharing-tab";
import { workspaceAnalyticsMessages } from "./analytics.messages";

const TABS = ["overview", "realtime", "content", "sharing"] as const;
type AnalyticsTab = (typeof TABS)[number];

function parseTab(raw: string | null): AnalyticsTab {
  return TABS.find((t) => t === raw) ?? "overview";
}

/**
 * Workspace Analytics (docs/design/workspace-analytics-tabs.md): Overview,
 * Realtime, Content and Sharing tabs, the active one in `?tab=` so a link
 * opens it. Sharing lists link creators and is shown to owners only.
 *
 * The tabs are plain imports of this one lazy route rather than lazy chunks
 * of their own: the frontend build sits at its chunk-count budget.
 */
export function WorkspaceAnalyticsPage() {
  const { workspaceId: workspaceParam } = useParams<{ workspaceId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const t = workspaceAnalyticsMessages();
  // Overview and Content share one range, so switching tabs keeps it.
  const [preset, setPreset] = useState<RangePreset>(DEFAULT_PRESET);

  // The URL may carry the slug; Realtime's query key must use the id.
  const {
    data: workspaces,
    isPending: workspacesPending,
    error: workspacesError,
    refetch: refetchWorkspaces,
    isFetching: workspacesFetching,
  } = useQuery<Workspace[]>({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
  });
  const workspaceId = workspaces?.find(
    (w) => w.slug === workspaceParam || w.id === workspaceParam,
  )?.id;
  const { data: me, isPending: mePending } = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
  });
  const { roles, query: membersQuery } = useWorkspaceMembersQuery(workspaceId);
  // Settled, or failed: a failed member list or `me` reads as "not an
  // owner", so a Sharing link falls back to Overview instead of spinning.
  const rolesKnown = !membersQuery.isPending && !mePending;
  const isOwner = !!roles?.some(
    (m) => m.user.id === me?.id && m.role === "owner",
  );

  const requested = parseTab(searchParams.get("tab"));
  // A non-owner who follows a Sharing link lands on Overview.
  const tab: AnalyticsTab =
    requested === "sharing" && rolesKnown && !isOwner ? "overview" : requested;

  const selectTab = (next: string) => {
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        if (next === "overview") params.delete("tab");
        else params.set("tab", next);
        return params;
      },
      { replace: true },
    );
  };

  if (!workspaceParam) return null;
  // Until the workspace list resolves the URL's slug to an id; a failed
  // list, or a slug that never resolves, is an error, not a spinner. A list
  // that loaded without this slug reads as a 404: no retry, the no-access
  // message instead.
  const unresolved = workspacesPending ? (
    <Loader />
  ) : isAuthExpiredError(workspacesError) ? null : (
    <LoadErrorState
      title={t.notFound}
      error={workspacesError ?? new HttpError("Workspace not found", 404)}
      onRetry={() => void refetchWorkspaces()}
      isRetrying={workspacesFetching}
      noAccessMessage={t.noAccess}
    />
  );

  return (
    // The workspace pages' gutter (p-4, p-6 from lg), and a measure: a
    // chart stretched across a wide monitor flattens every trend.
    <div className="max-w-5xl p-4 lg:p-6">
      <Tabs value={tab} onValueChange={selectTab} className="gap-6">
        <TabsList aria-label={t.label}>
          <TabsTrigger value="overview">{t.overview}</TabsTrigger>
          <TabsTrigger value="realtime">{t.realtime}</TabsTrigger>
          <TabsTrigger value="content">{t.content}</TabsTrigger>
          {isOwner && <TabsTrigger value="sharing">{t.sharing}</TabsTrigger>}
        </TabsList>

        <TabsContent value="overview">
          <OverviewTab
            workspaceParam={workspaceParam}
            preset={preset}
            onPresetChange={setPreset}
          />
        </TabsContent>
        <TabsContent value="realtime">
          {workspaceId ? <RealtimeTab workspaceId={workspaceId} /> : unresolved}
        </TabsContent>
        <TabsContent value="content">
          {workspaceId ? (
            <ContentTab
              workspaceId={workspaceId}
              preset={preset}
              onPresetChange={setPreset}
            />
          ) : (
            unresolved
          )}
        </TabsContent>
        <TabsContent value="sharing">
          {!workspaceId ? (
            unresolved
          ) : isOwner ? (
            <SharingTab workspaceId={workspaceId} />
          ) : (
            // Only reachable while the roles load: a known non-owner is
            // sent to Overview above.
            <Loader />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

export default WorkspaceAnalyticsPage;
