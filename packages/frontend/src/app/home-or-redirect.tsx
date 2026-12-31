import { useQuery } from "@tanstack/react-query";
import { fetchMeOptional } from "@/api/auth";
import { fetchWorkspaces } from "@/api/workspaces";
import { Suspense, useEffect } from "react";
import { lazyWithRetry } from "@/lib/lazy-with-retry";
import { Navigate, useLocation } from "react-router-dom";
import { Loader } from "@/components/loader";
import { workspaceHomePath } from "@/app/workspaces/workspace-paths";

const loadHomePage = () => import("@/app/home/page");
const HomePage = lazyWithRetry(loadHomePage);

/**
 * `/`: the homepage for a visitor, the workspace for someone signed in. A
 * link to a homepage section (`/#features`) is for reading, so it shows the
 * homepage to everyone; the nav there offers the way to the workspace.
 */
export function HomeOrRedirect() {
  const { hash } = useLocation();
  // Start the homepage chunk alongside the session check rather than after
  // it, so a signed-out visitor waits for one round trip, not two. A
  // redirected visitor pays only for a small unused chunk.
  useEffect(() => {
    void loadHomePage().catch(() => {});
  }, []);

  const { data: user, isLoading: userLoading } = useQuery({
    queryKey: ["me-optional"],
    queryFn: fetchMeOptional,
    retry: false,
  });

  const { data: workspaces, isLoading: workspacesLoading } = useQuery({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
    enabled: !!user,
  });

  if (userLoading || (user && workspacesLoading)) return <Loader />;

  const first = user ? workspaces?.[0] : undefined;
  const workspacePath = first ? workspaceHomePath(first.slug) : null;
  if (workspacePath && !hash) return <Navigate to={workspacePath} replace />;

  return (
    <Suspense fallback={<Loader />}>
      <HomePage workspacePath={workspacePath} />
    </Suspense>
  );
}
