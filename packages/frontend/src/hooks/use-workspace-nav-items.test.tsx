/**
 * The workspace sidebar navigation list.
 *
 * Templates and Analytics were once built inline in `app/Layout.tsx` and
 * copied into every editor shell, so adding an entry to one left the others
 * behind. These tests pin the list's shape; `nav-items-single-source.test.ts`
 * pins that this hook is the only place it is built.
 *
 * Analytics used to hide until `/analytics/enabled` answered true. Its
 * Realtime, Content and Sharing tabs need no warehouse, so it now shows in
 * every workspace (docs/design/workspace-analytics-tabs.md § Frontend).
 */

import type { ReactNode } from "react";
import { describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { Workspace } from "@/api/workspaces";
import { useWorkspaceNavItems } from "./use-workspace-nav-items";

function withWorkspace(chatEnabled: boolean) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const workspace: Workspace = {
    id: "ws-1",
    name: "Acme",
    slug: "acme",
    createdAt: "2026-01-01T00:00:00Z",
    chatEnabled,
  };
  client.setQueryData(["workspaces"], [workspace]);
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

const titles = (items: { main: Array<{ title: string }> }) =>
  items.main.map((i) => i.title);

describe("useWorkspaceNavItems", () => {
  it("scopes every entry to the workspace, Analytics included", () => {
    const { result } = renderHook(() => useWorkspaceNavItems("acme"), {
      wrapper: withWorkspace(true),
    });

    expect(titles(result.current)).toEqual([
      "Chat",
      "Documents",
      "Templates",
      "Analytics",
      "Trash",
      "Settings",
    ]);
    expect(result.current.main.map((i) => i.url)).toEqual([
      "/w/acme/chat",
      "/w/acme/documents",
      "/w/acme/templates",
      "/w/acme/analytics",
      "/w/acme/trash",
      "/w/acme/settings",
    ]);
  });

  it("leaves Chat out of a workspace that has not turned it on", () => {
    const { result } = renderHook(() => useWorkspaceNavItems("acme"), {
      wrapper: withWorkspace(false),
    });

    expect(titles(result.current)).toEqual([
      "Documents",
      "Templates",
      "Analytics",
      "Trash",
      "Settings",
    ]);
  });

  it("falls back to the workspace-less routes before a slug resolves", () => {
    // `/templates` and `/analytics` are routed only under `/w/:workspaceId`.
    const { result } = renderHook(() => useWorkspaceNavItems(undefined), {
      wrapper: withWorkspace(true),
    });

    expect(result.current.main.map((i) => i.url)).toEqual([
      "/documents",
      "/settings",
    ]);
  });
});
