import { useEffect } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { fetchMeOptional } from "@/api/auth";
import { fetchWorkspaces } from "@/api/workspaces";
import { NavBar } from "./nav-bar";
import { Footer } from "./footer";
import { useBrandFonts } from "@/lib/brand-fonts";
import { useBrandGround } from "./brand-ground";
import { workspaceHomePath } from "@/app/workspaces/workspace-paths";

/**
 * The page chrome every **public** route shares with the landing page: the
 * sticky `NavBar`, the `Footer`, and the `--wb-bg` surface between them.
 *
 * It exists because `/templates` and `/t/:id` sit outside `PrivateRoute` on
 * purpose — a template link is handed to people who may not have an account —
 * and a stranger arriving there was previously dropped onto a bare page with
 * no way back to anything. Wrapping them here makes the two public template
 * surfaces read as the same site as `/`.
 *
 * It resolves `workspacePath` itself rather than taking it as a prop, so a
 * caller only has to say what it is, not re-derive who is looking at it. Both
 * probes are optional: the page renders either way, and they only decide which
 * CTA the nav offers.
 */
export function MarketingPage({
  children,
  signInTo,
}: {
  children: React.ReactNode;
  /**
   * Where the signed-out nav CTA goes. Pass a `returnTo` so signing in from
   * here comes back here.
   */
  signInTo?: string;
}) {
  useBrandFonts();
  useBrandGround();
  useScrollToTopOnPush();
  const me = useQuery({
    queryKey: ["me-optional"],
    queryFn: fetchMeOptional,
    retry: false,
  });

  const workspaces = useQuery({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
    enabled: !!me.data,
    retry: false,
  });

  // Null for a signed-out visitor *and* for a signed-in one with no workspace
  // yet, which is the same thing the landing page does with them.
  const first = workspaces.data?.[0];
  const workspacePath = first ? workspaceHomePath(first.slug) : null;

  return (
    <div className="flex min-h-app flex-col bg-[color:var(--wb-bg)]">
      <NavBar workspacePath={workspacePath} signInTo={signInTo} />
      <main className="flex-1">{children}</main>
      <Footer />
    </div>
  );
}

/**
 * A router `Link` keeps the window's scroll position, so following the
 * footer's Compare links (or "Other comparisons") opened the next page near
 * its bottom. Start a pushed or replaced page at the top; leave POP (Back and
 * Forward) to the browser's own restoration, and a `#hash` to `hash-scroll.ts`.
 */
function useScrollToTopOnPush() {
  const { pathname, hash } = useLocation();
  const navigationType = useNavigationType();
  useEffect(() => {
    if (navigationType !== "POP" && !hash) window.scrollTo(0, 0);
  }, [pathname, hash, navigationType]);
}
