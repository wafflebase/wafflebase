import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatMessageDto, ChatUnfurlDto } from "@/api/chat";
import { HttpError } from "@/api/http-error";
import { chatKeys, type ChatLine } from "@/components/chat/chat-cache";
import { LinkUnfurls } from "@/components/chat/link-unfurls";

const { dismissUnfurl, toastError } = vi.hoisted(() => ({
  dismissUnfurl: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock("@/api/chat", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/chat")>()),
  dismissUnfurl,
}));
vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn() } }));

const ME = 7;

function card(over: Partial<ChatUnfurlDto> = {}): ChatUnfurlDto {
  return {
    url: "https://example.com/post?a=1&b=2",
    kind: "link",
    title: "A post",
    description: "What the post says.",
    siteName: "Example",
    imageUrl: null,
    imageWidth: null,
    imageHeight: null,
    ...over,
  };
}

function message(
  unfurls: ChatUnfurlDto[],
  authorId: number = ME,
): ChatMessageDto {
  return {
    id: "m1",
    channelId: "c1",
    seq: 1,
    author: { id: authorId, username: "minji", photo: null },
    body: unfurls.map((u) => u.url).join(" "),
    threadRootId: null,
    replyCount: 0,
    lastReplyAt: null,
    editedAt: null,
    deleted: false,
    createdAt: "2026-12-20T00:00:00.000Z",
    unfurls,
  } as unknown as ChatMessageDto;
}

function setup(m: ChatMessageDto) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setQueryData(chatKeys.messages(m.channelId), [m]);
  function Live() {
    // Re-render from the cache, as the log does.
    const rows = client.getQueryData<ChatMessageDto[]>(
      chatKeys.messages(m.channelId),
    );
    const line = (rows?.[0] ?? m) as ChatLine;
    return (
      <LinkUnfurls message={line} me={ME} workspaceId="ws" tabbable />
    );
  }
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Live />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const rerender = () =>
    view.rerender(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <Live />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  return { client, rerender };
}

const cached = (client: QueryClient) =>
  client.getQueryData<ChatMessageDto[]>(chatKeys.messages("c1"))![0].unfurls;

beforeEach(() => {
  dismissUnfurl.mockReset();
  toastError.mockReset();
});

describe("LinkUnfurls", () => {
  it("renders a card per unfurl: site, title link, description", () => {
    setup(
      message([
        card(),
        card({
          url: "https://other.test/x",
          title: null,
          siteName: null,
          description: null,
        }),
      ]),
    );
    // The site name a page claims, then the host it really is.
    expect(screen.getByText("Example · example.com")).toBeTruthy();
    const link = screen.getByRole("link", { name: "A post" });
    expect(link.getAttribute("href")).toBe("https://example.com/post?a=1&b=2");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByText("What the post says.")).toBeTruthy();
    // No title: the host is the link text.
    expect(screen.getByRole("link", { name: "other.test" })).toBeTruthy();
  });

  it("renders fetched fields as text, never markup", () => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <LinkUnfurls
          message={
            message([
              card({
                title: "<img src=x onerror=alert(1)>",
                description: "<b>bold</b>",
              }),
            ]) as ChatLine
          }
          me={ME}
          workspaceId="ws"
          tabbable
        />
      </QueryClientProvider>,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    expect(screen.getByText("<b>bold</b>")).toBeTruthy();
  });

  it("drops a non-web link and a non-backend image", () => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <LinkUnfurls
          message={
            message([
              card({ url: "javascript:alert(1)" }),
              card({
                url: "https://example.com/b",
                imageUrl: "https://tracker.test/pixel.png",
              }),
            ]) as ChatLine
          }
          me={ME}
          workspaceId="ws"
          tabbable
        />
      </QueryClientProvider>,
    );
    expect(container.querySelectorAll("[data-unfurl-url]")).toHaveLength(1);
    expect(container.querySelector("img")).toBeNull();
  });

  it("sizes the image from its dimensions so nothing jumps", () => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <LinkUnfurls
          message={
            message([
              card({
                imageUrl: "/images/unfurl%2Fa.png",
                imageWidth: 1200,
                imageHeight: 600,
              }),
              card({
                url: "https://example.com/tall",
                imageUrl: "/images/unfurl%2Fb.png",
                imageWidth: 400,
                imageHeight: 800,
              }),
              card({
                url: "https://example.com/nodims",
                imageUrl: "/images/unfurl%2Fc.png",
              }),
            ]) as ChatLine
          }
          me={ME}
          workspaceId="ws"
          tabbable
        />
      </QueryClientProvider>,
    );
    const [wide, tall, nodims] = Array.from(container.querySelectorAll("img"));
    expect(wide.getAttribute("src")).toMatch(/\/images\/unfurl%2Fa\.png$/);
    expect(wide.getAttribute("loading")).toBe("lazy");
    expect(wide.getAttribute("alt")).toBe("");
    expect(wide.style.aspectRatio).toBe("1200 / 600");
    expect(wide.style.width).toBe("360px");
    // Capped by height: 360 tall at 1:2 is 180 wide.
    expect(tall.style.width).toBe("180px");
    expect(nodims.style.aspectRatio).toBe("");
    expect(nodims.className).toContain("object-cover");
    expect(nodims.className).toContain("h-60");
  });

  it("shows the remove button only to the author", () => {
    const { unmount } = render(
      <QueryClientProvider client={new QueryClient()}>
        <LinkUnfurls
          message={message([card()], 99) as ChatLine}
          me={ME}
          workspaceId="ws"
          tabbable
        />
      </QueryClientProvider>,
    );
    expect(screen.queryByRole("button", { name: /Remove preview/ })).toBeNull();
    unmount();
    setup(message([card()]));
    expect(
      screen.getByRole("button", { name: "Remove preview of A post" }),
    ).toBeTruthy();
  });

  it("dismisses with the url as written and removes the card at once", async () => {
    let resolve!: () => void;
    dismissUnfurl.mockReturnValue(new Promise<void>((r) => (resolve = r)));
    const { client, rerender } = setup(
      message([card(), card({ url: "https://keep.test/" , title: "Keep" })]),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Remove preview of A post" }),
    );
    await waitFor(() =>
      expect(dismissUnfurl).toHaveBeenCalledWith(
        "ws",
        "m1",
        "https://example.com/post?a=1&b=2",
      ),
    );
    expect(cached(client)?.map((u) => u.url)).toEqual(["https://keep.test/"]);
    rerender();
    expect(screen.queryByRole("link", { name: "A post" })).toBeNull();
    resolve();
  });

  it("leaves the card gone on a 404", async () => {
    dismissUnfurl.mockRejectedValue(new HttpError("Not Found", 404));
    const { client } = setup(message([card()]));
    fireEvent.click(
      screen.getByRole("button", { name: "Remove preview of A post" }),
    );
    await waitFor(() => expect(dismissUnfurl).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(cached(client)).toEqual([]);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("puts the card back and says so on another failure", async () => {
    dismissUnfurl.mockRejectedValue(new HttpError("Server down", 500));
    const { client } = setup(
      message([card(), card({ url: "https://keep.test/", title: "Keep" })]),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Remove preview of A post" }),
    );
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(cached(client)?.map((u) => u.url)).toEqual([
      "https://example.com/post?a=1&b=2",
      "https://keep.test/",
    ]);
  });

  it("opens an image link in the lightbox", async () => {
    setup(
      message([
        card({
          url: "https://cdn.test/photos/cat%20nap.jpg",
          kind: "image",
          title: null,
          description: null,
          siteName: null,
          imageUrl: "/images/unfurl%2Fcat.jpg",
          imageWidth: 800,
          imageHeight: 600,
        }),
      ]),
    );
    expect(screen.queryByRole("link")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "View image cat nap.jpg" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("cat nap.jpg");
  });

  it("leaves no empty box when an image will not load", () => {
    setup(
      message([
        card({ imageUrl: "/images/a.png", imageWidth: 10, imageHeight: 10 }),
        card({
          url: "https://cdn.test/shot.png",
          kind: "image",
          title: null,
          description: null,
          siteName: null,
          imageUrl: "/images/b.png",
          imageWidth: 10,
          imageHeight: 10,
        }),
      ]),
    );
    for (const img of Array.from(document.querySelectorAll("img"))) {
      fireEvent.error(img);
    }
    expect(document.querySelector("img")).toBeNull();
    // The link card keeps its title; the image link falls back to a link.
    expect(screen.getByRole("link", { name: "A post" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "shot.png" })).toHaveAttribute(
      "href",
      "https://cdn.test/shot.png",
    );
  });
});
