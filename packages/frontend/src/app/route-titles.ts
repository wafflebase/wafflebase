import { matchPath } from "react-router-dom";
import { routeTitleMessages } from "@/app/route-titles.messages";

// Declarative route → title mapping. First match wins. `pageOwnsTab` marks a
// page that writes the browser tab's title itself (Chat puts the channel
// there; `ChatStreamHost` adds the unread count on every route). Layout must stay off the tab there — a parent's
// effect runs after its child's, so writing it would overwrite the page on
// mount — but still shows `title` in the header. `mobileOwnsHeader` marks a
// page whose own header replaces the site header on a phone (an open
// channel's, with its Back button), so the two do not stack.
//
// `title` is a message key, so the table stays a module constant and the
// text is looked up in the UI language when a route is matched.
const ROUTE_TITLES: Array<{
  path: string;
  title: keyof ReturnType<typeof routeTitleMessages>;
  pageOwnsTab?: boolean;
  mobileOwnsHeader?: boolean;
}> = [
  { path: "/w/:workspaceId/chat", title: "chat", pageOwnsTab: true },
  {
    path: "/w/:workspaceId/chat/:channelId",
    title: "chat",
    pageOwnsTab: true,
    mobileOwnsHeader: true,
  },
  { path: "/w/:workspaceId/analytics", title: "analytics" },
  { path: "/w/:workspaceId/analytics/:id", title: "documentAnalytics" },
  { path: "/w/:workspaceId/templates", title: "templates" },
  { path: "/w/:workspaceId/settings", title: "settings" },
  { path: "/w/:workspaceId/settings/webhooks/:webhookId", title: "webhook" },
  { path: "/w/:workspaceId/settings/audit-log", title: "auditLog" },
  { path: "/w/:workspaceId/trash", title: "trash" },
  { path: "/w/:workspaceId/documents", title: "documents" },
  // The home redirects at once; a fallback title for the instant before.
  { path: "/w/:workspaceId", title: "documents" },
  { path: "/settings", title: "settings" },
  { path: "/documents", title: "documents" },
  { path: "/", title: "documents" },
];

/**
 * The header title for a path ("" for an unnamed route), and whether the page
 * there writes the tab title itself, and whether it draws its own header on
 * a phone.
 */
export function routeTitle(pathname: string): {
  title: string;
  pageOwnsTab: boolean;
  mobileOwnsHeader: boolean;
} {
  const route = ROUTE_TITLES.find((r) => matchPath(r.path, pathname));
  return {
    title: route ? routeTitleMessages()[route.title] : "",
    pageOwnsTab: !!route?.pageOwnsTab,
    mobileOwnsHeader: !!route?.mobileOwnsHeader,
  };
}
