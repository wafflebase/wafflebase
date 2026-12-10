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

import { describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";

import { useWorkspaceNavItems } from "./use-workspace-nav-items";

const titles = (items: { main: Array<{ title: string }> }) =>
  items.main.map((i) => i.title);

describe("useWorkspaceNavItems", () => {
  it("scopes every entry to the workspace, Analytics included", () => {
    const { result } = renderHook(() => useWorkspaceNavItems("acme"));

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

  it("falls back to the workspace-less routes before a slug resolves", () => {
    // `/templates` and `/analytics` are routed only under `/w/:workspaceId`.
    const { result } = renderHook(() => useWorkspaceNavItems(undefined));

    expect(result.current.main.map((i) => i.url)).toEqual([
      "/documents",
      "/settings",
    ]);
  });
});
