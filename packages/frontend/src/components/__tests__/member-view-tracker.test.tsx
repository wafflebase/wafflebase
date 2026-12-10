/**
 * A signed-in member's document views reach the member ingest
 * (docs/design/workspace-analytics-tabs.md § Frontend): one session per
 * document the route shows, none elsewhere, none while opted out.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useNavigate } from "react-router-dom";

const sent: { documentId: string; eventType: string; beacon?: boolean }[] = [];
const fetchRecordViews = vi.fn(() => Promise.resolve<boolean | null>(true));
let sessions = 0;
vi.mock("@/api/analytics", () => ({
  sendMemberViewEvents: (i: {
    documentId: string;
    eventType: string;
    beacon?: boolean;
  }) => sent.push(i),
  sendViewEvents: vi.fn(),
  getVisitorId: () => "v-1",
  newSessionId: () => `s-${++sessions}`,
  fetchRecordViews: () => fetchRecordViews(),
}));

import { MemberViewTracker } from "@/components/member-view-tracker";
import { RECORD_VIEWS_KEY } from "@/hooks/use-record-views";

// Document routes carry UUIDs; the shared parser accepts nothing else.
const DOC_1 = "00000000-0000-4000-8000-000000000001";
const DOC_2 = "00000000-0000-4000-8000-000000000002";

let navigate: (to: string) => void = () => {};
function Navigator() {
  navigate = useNavigate();
  return null;
}

let client: QueryClient;
function renderAt(path: string) {
  client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Navigator />
        <MemberViewTracker />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

/** Until the setting has loaded and React has rendered with it. */
const flush = async () => {
  await waitFor(() =>
    expect(client.getQueryState(RECORD_VIEWS_KEY)?.status).toBe("success"),
  );
  await act(async () => {});
};
const events = () => sent.map((e) => `${e.documentId}:${e.eventType}`);

describe("MemberViewTracker", () => {
  beforeEach(() => {
    sent.length = 0;
    sessions = 0;
    fetchRecordViews.mockResolvedValue(true);
  });
  afterEach(() => cleanup());

  it("opens a session for the document the route shows", async () => {
    renderAt(`/d/${DOC_1}`);
    await flush();
    expect(events()).toEqual([`${DOC_1}:open`]);
  });

  it("closes one document's session and opens the next on navigation", async () => {
    renderAt(`/s/${DOC_1}`);
    await flush();
    act(() => navigate(`/p/${DOC_2}`));
    expect(events()).toEqual([
      `${DOC_1}:open`,
      `${DOC_1}:close`,
      `${DOC_2}:open`,
    ]);
    expect(sent[1].beacon).toBe(true);
  });

  it("closes the session on leaving for a non-document page", async () => {
    renderAt(`/d/${DOC_1}`);
    await flush();
    act(() => navigate("/w/team"));
    expect(events()).toEqual([`${DOC_1}:open`, `${DOC_1}:close`]);
  });

  it("sends nothing and fetches no setting on a non-document route", async () => {
    fetchRecordViews.mockClear();
    renderAt("/w/team/settings");
    await act(async () => {});
    expect(sent).toHaveLength(0);
    expect(fetchRecordViews).not.toHaveBeenCalled();
  });

  it("fetches the setting once a document route is reached", async () => {
    fetchRecordViews.mockClear();
    renderAt("/w/team");
    await act(async () => {});
    expect(fetchRecordViews).not.toHaveBeenCalled();
    act(() => navigate(`/d/${DOC_1}`));
    await flush();
    expect(fetchRecordViews).toHaveBeenCalledTimes(1);
    expect(events()).toEqual([`${DOC_1}:open`]);
  });

  it("sends nothing while opted out", async () => {
    fetchRecordViews.mockResolvedValue(false);
    renderAt(`/d/${DOC_1}`);
    await flush();
    expect(sent).toHaveLength(0);
  });

  it("sends nothing against a backend without the setting", async () => {
    fetchRecordViews.mockResolvedValue(null);
    renderAt(`/d/${DOC_1}`);
    await flush();
    expect(sent).toHaveLength(0);
  });

  it("sends nothing before the setting loads", () => {
    fetchRecordViews.mockReturnValue(new Promise(() => {}));
    renderAt(`/d/${DOC_1}`);
    expect(sent).toHaveLength(0);
  });

  it("closes the session when the person opts out", async () => {
    renderAt(`/d/${DOC_1}`);
    await flush();
    act(() => client.setQueryData(RECORD_VIEWS_KEY, false));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(events()).toEqual([`${DOC_1}:open`, `${DOC_1}:close`]);
  });
});
