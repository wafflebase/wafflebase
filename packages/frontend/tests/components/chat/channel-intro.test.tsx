import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import type { ChannelSummary } from "@/api/chat";
import { ChannelIntro } from "@/components/chat/channel-intro";

const general = (over: Partial<ChannelSummary> = {}) =>
  ({
    id: "general",
    kind: "public",
    name: "general",
    topic: null,
    archived: false,
    isDefault: true,
    isMember: true,
    canManage: true,
    members: [],
    lastSeq: 0,
    lastReadSeq: 0,
    unreadCount: 0,
    mentionCount: 0,
    lastMessageAt: null,
    ...over,
  }) satisfies ChannelSummary;

function renderIntro(props: Partial<Parameters<typeof ChannelIntro>[0]>) {
  return render(
    <MemoryRouter>
      <ChannelIntro channel={general()} me={1} {...props} />
    </MemoryRouter>,
  );
}

afterEach(cleanup);

describe("ChannelIntro on a first visit", () => {
  it("offers Invite people and Go to Documents in an empty #general", () => {
    renderIntro({
      empty: true,
      inviteHref: "/w/acme/settings#members",
      documentsHref: "/w/acme/documents",
    });
    expect(
      screen.getByRole("link", { name: "Invite people" }).getAttribute("href"),
    ).toBe("/w/acme/settings#members");
    expect(
      screen.getByRole("link", { name: "Go to Documents" }).getAttribute("href"),
    ).toBe("/w/acme/documents");
  });

  it("offers invites only when the host says the reader may", () => {
    renderIntro({ empty: true, documentsHref: "/w/acme/documents" });
    expect(screen.queryByRole("link", { name: "Invite people" })).toBeNull();
    expect(screen.getByRole("link", { name: "Go to Documents" })).toBeTruthy();
  });

  it("reverts to its ordinary form once the channel has a message", () => {
    renderIntro({
      empty: false,
      inviteHref: "/w/acme/settings#members",
      documentsHref: "/w/acme/documents",
    });
    expect(screen.queryByRole("link", { name: "Invite people" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Go to Documents" })).toBeNull();
  });

  it("is only for the workspace's default channel", () => {
    render(
      <MemoryRouter>
        <ChannelIntro
          channel={general({ id: "c2", name: "random", isDefault: false })}
          me={1}
          empty
          inviteHref="/w/acme/settings#members"
          documentsHref="/w/acme/documents"
        />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("link", { name: "Go to Documents" })).toBeNull();
  });
});

describe("ChannelIntro in Korean", () => {
  afterEach(() => setLocale(DEFAULT_LOCALE));

  it("renders its copy and actions in Korean", () => {
    setLocale("ko");
    renderIntro({
      empty: true,
      inviteHref: "/w/acme/settings#members",
      documentsHref: "/w/acme/documents",
    });
    expect(screen.getByText("#general 채널이 시작되는 곳입니다.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "사람 초대" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "문서로 이동" })).toBeTruthy();
  });
});
