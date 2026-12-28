import {
  BrowserRouter as Router,
  Navigate,
  Routes,
  Route,
  useParams,
} from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Suspense, useState } from "react";
import { lazyWithRetry } from "@/lib/lazy-with-retry";
import { shouldRetryQuery } from "@/lib/query-retry";
import { isPrivatePath } from "@/lib/private-path";
import { Loader } from "@/components/loader";

import { PublicRoute } from "./PublicRoute";
import { ThemeProvider } from "./components/theme-provider";
import { HomeOrRedirect } from "./app/home-or-redirect";
import { AnalyticsTracker } from "./analytics";
import { NavigationGuardProvider } from "./components/navigation-guard/navigation-guard-provider";
import { DesktopNavigation } from "./components/desktop-navigation";
import { LaunchOverlayRelease } from "./components/launch-overlay-release";
import { EdgeSwipeBack } from "./components/edge-swipe-back";
import { EditorRoute } from "./components/editor-route";

// Lazy because it mounts the YorkieProvider: a static import would put the
// Yorkie SDK on the critical path of the public pages (`/`, `/login`,
// `/templates`), none of which open a Yorkie document.
const loadPrivateRoute = () => import("./PrivateRoute");
const PrivateRoute = lazyWithRetry(() =>
  loadPrivateRoute().then((m) => ({ default: m.PrivateRoute })),
);
// A signed-in deep link (`/s/:id`, `/w/:slug`) needs the guard before it can
// even ask who the user is, so start its chunk while the entry evaluates
// rather than after the router first renders. Public routes skip it.
if (isPrivatePath(window.location.pathname)) {
  void loadPrivateRoute().catch(() => {});
}
const Login = lazyWithRetry(() => import("@/app/login/page"));
const Documents = lazyWithRetry(() => import("@/app/documents/page"));
const DocumentDetail = lazyWithRetry(
  () => import("@/app/documents/document-detail"),
);
const SharedDocument = lazyWithRetry(
  () => import("@/app/shared/shared-document"),
);
const TemplateLanding = lazyWithRetry(
  () => import("@/app/templates/template-landing"),
);
const TemplateReviewQueue = lazyWithRetry(
  () => import("@/app/templates/template-review-queue"),
);
const AccountsAdmin = lazyWithRetry(
  () => import("@/app/admin/accounts-page")
);
const ReportQueue = lazyWithRetry(
  () => import("@/app/moderation/report-queue"),
);
const PublicTemplates = lazyWithRetry(
  () => import("@/app/templates/public-templates"),
);
const Settings = lazyWithRetry(() => import("@/app/settings/page"));
const NotFoundPage = lazyWithRetry(() => import("@/app/home/not-found-page"));
const ComparePage = lazyWithRetry(
  () => import("@/app/home/compare/compare-page"),
);
const VisualHarnessPage = lazyWithRetry(
  () => import("@/app/harness/visual/page"),
);
const InteractionHarnessPage = lazyWithRetry(
  () => import("@/app/harness/interaction/page"),
);
/**
 * DEV-only, unlike the two harness routes above, and the reason is measurable.
 *
 * This one mounts the real `DocsFormattingToolbar`, which makes it a SECOND
 * separately-split importer of modules previously reached only through `docs-view`.
 * Vite responds with the usual second-importer hoist, and a production build gained
 * SEVEN chunks (147 -> 154): the route itself plus `docs-view`, `docx-actions`,
 * `use-mobile`, `button`, `IconHash` and `IconPalette` lifted out of the docs route
 * chunk. That changes the download shape of a real user-facing route to serve a page
 * no user can reach.
 *
 * `import.meta.env.DEV` is statically replaced at build time, so the import edge
 * disappears from the production graph entirely and the count returns to 147. The
 * browser lanes are unaffected: they all run against `vite` dev servers created in
 *-process (`verify-interaction-browser.mjs`, `verify-hunt-oracles.mjs`,
 * `hunt-ui-runner.mjs`), where DEV is true.
 */
const HuntHarnessPage = import.meta.env.DEV
  ? lazyWithRetry(() => import("@/app/harness/hunt/page"))
  : null;
const DocsDetail = lazyWithRetry(() => import("@/app/docs/docs-detail"));
const SlidesDetail = lazyWithRetry(() => import("@/app/slides/slides-detail"));
const FileDetail = lazyWithRetry(() => import("@/app/files/file-detail"));
const NotesDetail = lazyWithRetry(() => import("@/app/notes/notes-detail"));
const BoardDetail = lazyWithRetry(() => import("@/app/board/board-detail"));
const FormDetail = lazyWithRetry(() => import("@/app/forms/form-detail"));
const FormRespondPage = lazyWithRetry(
  () => import("@/app/forms/respond/form-respond-page"),
);
const DocumentAnalyticsPage = lazyWithRetry(
  () => import("@/app/analytics/document-analytics"),
);
const Layout = lazyWithRetry(() => import("./app/Layout"));

const WorkspaceHome = lazyWithRetry(
  () => import("@/app/workspaces/workspace-home"),
);
const WorkspaceDocuments = lazyWithRetry(
  () => import("@/app/workspaces/workspace-documents"),
);
const WorkspaceSettings = lazyWithRetry(
  () => import("@/app/workspaces/workspace-settings"),
);
const WorkspaceAnalytics = lazyWithRetry(
  () => import("@/app/workspaces/workspace-analytics"),
);
const WorkspaceTemplates = lazyWithRetry(
  () => import("@/app/workspaces/workspace-templates"),
);
const WorkspaceTrash = lazyWithRetry(
  () => import("@/app/documents/trash-page"),
);
const WorkspaceChat = lazyWithRetry(() => import("@/app/chat/chat-page"));
const WebhookDetailPage = lazyWithRetry(
  () => import("@/app/workspaces/webhooks/webhook-detail-page"),
);
const AuditLogPage = lazyWithRetry(
  () => import("@/app/workspaces/audit/audit-log-page"),
);
const InviteAccept = lazyWithRetry(
  () => import("@/app/workspaces/invite-accept"),
);
const CopyDemoPage = lazyWithRetry(() => import("@/app/demo/copy-demo-page"));
const OAuthConsentPage = lazyWithRetry(
  () => import("@/app/oauth/consent-page"),
);

/**
 * Data sources moved into workspace settings; keep old links and bookmarks
 * landing on the section instead of a blank route.
 */
function WorkspaceDataSourcesRedirect() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <Navigate to={`/w/${workspaceId}/settings#datasources`} replace />;
}

function App() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: shouldRetryQuery } },
      }),
  );

  return (
    <ThemeProvider defaultTheme="system" storageKey="vite-ui-theme">
      <TooltipProvider delayDuration={0}>
        <QueryClientProvider client={queryClient}>
          <Router basename={import.meta.env.VITE_FRONTEND_BASENAME}>
            {/* Inside the router so it can wrap the navigator, and above the
                routes so an editor deeper down can hold back a sidebar click
                that would discard its unpushed edits
                (docs/design/sync-status.md). */}
            <NavigationGuardProvider>
              <AnalyticsTracker />
              <DesktopNavigation />
              <LaunchOverlayRelease />
              <EdgeSwipeBack />
              <Suspense fallback={<Loader />}>
                <Routes>
                  <Route element={<PublicRoute />}>
                    <Route path="/login" element={<Login />} />
                  </Route>
                  <Route path="/harness/visual" element={<VisualHarnessPage />} />
                  <Route
                    path="/harness/interaction"
                    element={<InteractionHarnessPage />}
                  />
                  {HuntHarnessPage && (
                    <Route path="/harness/hunt" element={<HuntHarnessPage />} />
                  )}
                  <Route path="/shared/:token" element={<SharedDocument />} />
                  {/* Public on purpose: a form's respondent page answers
                      anonymous respondents for a `link` audience and asks a
                      `members` audience to sign in itself
                      (docs/design/forms/forms.md). */}
                  <Route path="/r/:publicId" element={<FormRespondPage />} />
                  {/* Public on purpose: a template link is handed to people who
                      may not have an account yet (docs/design/template-gallery.md). */}
                  <Route path="/t/:id" element={<TemplateLanding />} />
                  {/* Public for the same reason: a gallery nobody can browse
                      without an account is not a public gallery. Using a
                      template still needs one. */}
                  <Route path="/templates" element={<PublicTemplates />} />
                  {/* Public marketing pages. Each also ships as a real HTML
                      file so a plain GET answers 200 (compare-pages/plugin.ts). */}
                  <Route path="/compare" element={<ComparePage />} />
                  <Route path="/compare/:slug" element={<ComparePage />} />
                  <Route path="/" element={<HomeOrRedirect />} />
                  <Route element={<PrivateRoute />}>
                    <Route element={<Layout />}>
                      {/* The home: redirects to Chat or Documents, wherever
                          the person last worked (chat-first-workspace.md). */}
                      <Route
                        path="/w/:workspaceId"
                        element={<WorkspaceHome />}
                      />
                      <Route
                        path="/w/:workspaceId/documents"
                        element={<WorkspaceDocuments />}
                      />
                      <Route
                        path="/w/:workspaceId/chat/:channelId?"
                        element={<WorkspaceChat />}
                      />
                      <Route
                        path="/w/:workspaceId/templates"
                        element={<WorkspaceTemplates />}
                      />
                      <Route
                        path="/w/:workspaceId/datasources"
                        element={<WorkspaceDataSourcesRedirect />}
                      />
                      <Route
                        path="/w/:workspaceId/trash"
                        element={<WorkspaceTrash />}
                      />
                      <Route
                        path="/w/:workspaceId/analytics"
                        element={<WorkspaceAnalytics />}
                      />
                      <Route
                        path="/w/:workspaceId/settings"
                        element={<WorkspaceSettings />}
                      />
                      <Route
                        path="/w/:workspaceId/settings/webhooks/:webhookId"
                        element={<WebhookDetailPage />}
                      />
                      <Route
                        path="/w/:workspaceId/settings/audit-log"
                        element={<AuditLogPage />}
                      />
                      <Route path="/documents" element={<Documents />} />
                      {/* Workspace-less: "/" resolves the user's workspace. */}
                      <Route path="/datasources" element={<Navigate to="/" replace />} />
                      {/* The admin allowlist lives in the backend, so this
                          route is behind PrivateRoute and nothing more: a
                          non-reviewer who reaches it gets a 403 from the queue
                          request. Hiding it client-side would be decoration. */}
                      <Route
                        path="/admin/templates"
                        element={<TemplateReviewQueue />}
                      />
                      {/* Gated by the backend's admin allowlist, like
                          /admin/templates. */}
                      <Route path="/admin/reports" element={<ReportQueue />} />
                      <Route
                        path="/admin/accounts"
                        element={<AccountsAdmin />}
                      />
                      <Route path="/settings" element={<Settings />} />
                      {/* Nested under the workspace so Layout resolves the
                          current workspace for the sidebar, and inside Layout so
                          it shows the global sidebar + header. */}
                      <Route
                        path="/w/:workspaceId/analytics/:id"
                        element={<DocumentAnalyticsPage />}
                      />
                    </Route>
                    <Route path="/invite/:token" element={<InviteAccept />} />
                    {/* "Copy to my workspace" on the homepage demo. Private so
                        a signed-out visitor signs in with returnTo and comes
                        back here (docs/design/onboarding.md). */}
                    <Route path="/demo/copy" element={<CopyDemoPage />} />
                    {/* An agent's OAuth sign-in lands here. Private so a
                        signed-out visitor signs in with returnTo and comes
                        back to the same request (docs/design/remote-mcp.md). */}
                    <Route
                      path="/oauth/consent"
                      element={<OAuthConsentPage />}
                    />
                    <Route element={<EditorRoute />}>
                      <Route path="/d/:id" element={<DocsDetail />} />
                      <Route path="/p/:id" element={<SlidesDetail />} />
                      <Route path="/s/:id" element={<DocumentDetail />} />
                      <Route path="/f/:id" element={<FileDetail />} />
                      <Route path="/n/:id" element={<NotesDetail />} />
                      <Route path="/b/:id" element={<BoardDetail />} />
                      <Route path="/q/:id" element={<FormDetail />} />
                    </Route>
                  </Route>
                  {/* Anything no route above claims, signed in or not: a
                      public brand page with a way back to `/`. Top level, not
                      inside PrivateRoute, so a stranger's mistyped link is not
                      bounced to sign-in first, and an unknown `/w/<ws>/…` is
                      answered as missing rather than as an empty workspace
                      screen. `/docs` never reaches it: the dev server proxies
                      it and production serves it as its own site. */}
                  <Route path="*" element={<NotFoundPage />} />
                </Routes>
              </Suspense>
            </NavigationGuardProvider>
          </Router>
        </QueryClientProvider>
        <Toaster />
      </TooltipProvider>
    </ThemeProvider>
  );
}

export default App;
