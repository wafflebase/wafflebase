import type { ReactElement, ReactNode } from "react";
import {
  cleanup,
  fireEvent,
  render as rtlRender,
  screen,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CustomEmojiDto } from "@/api/chat-emoji";
import { chatKeys } from "@/components/chat/chat-cache";
import { encodeAnchor } from "@/components/chat/document-link";
import { MessageBody } from "@/components/chat/message-body";

vi.mock("@/api/chat-emoji", async (importActual) => ({
  ...(await importActual<typeof import("@/api/chat-emoji")>()),
  fetchCustomEmoji: vi.fn(() => Promise.resolve([])),
}));

const SHIPIT: CustomEmojiDto = {
  id: "0b6f3c2e-8a4d-4f1e-9c7b-2d5e6f708192",
  name: "shipit",
  url: "/emoji/shipit.png",
  createdBy: null,
  createdAt: "2026-12-01T00:00:00.000Z",
};
const PARROT: CustomEmojiDto = {
  ...SHIPIT,
  id: "1b6f3c2e-8a4d-4f1e-9c7b-2d5e6f708192",
  name: "party-parrot",
};

/** Render inside a query client whose `w1` holds `:shipit:` and a parrot. */
function render(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(chatKeys.customEmoji("w1"), [SHIPIT, PARROT]);
  return rtlRender(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

describe("MessageBody", () => {
  it("renders a mention token as a chip", () => {
    render(<MessageBody body="hi @[minji](2) there" />);
    const chip = screen.getByText("@minji");
    expect(chip).toHaveAttribute("data-mention-user-id", "2");
  });

  it("draws a body of a few emoji and nothing else large", () => {
    const { container, rerender } = render(<MessageBody body="🎉🎉" />);
    expect(container.querySelector("[data-jumbomoji]")).not.toBeNull();
    rerender(<MessageBody body="party 🎉" />);
    expect(container.querySelector("[data-jumbomoji]")).toBeNull();
  });

  describe("custom emoji", () => {
    const images = (container: HTMLElement) =>
      [...container.querySelectorAll("img.custom-emoji")].map((img) =>
        img.getAttribute("alt"),
      );

    it("draws a known :name: as its image and an unknown one as text", () => {
      const { container } = render(
        <MessageBody body="ship it :shipit: :nope: ok" workspaceId="w1" />,
      );
      expect(images(container)).toEqual([":shipit:"]);
      const img = container.querySelector("img.custom-emoji")!;
      // The stored url is backend-relative, and the SPA and the API sit on
      // different origins, so it is rendered through `resolveImageUrl`.
      expect(img.getAttribute("src")).toBe(
        `${import.meta.env.VITE_BACKEND_API_URL}${SHIPIT.url}`,
      );
      expect(img.className).toMatch(/size-\[1\.375em\]/);
      expect(container.textContent).toBe("ship it  :nope: ok");
      expect(container.querySelector("[data-jumbomoji]")).toBeNull();
    });

    it("keeps :name: as text without a workspace", () => {
      const { container } = render(<MessageBody body=":shipit:" />);
      expect(images(container)).toEqual([]);
      expect(container.textContent).toBe(":shipit:");
      expect(container.querySelector("[data-jumbomoji]")).toBeNull();
    });

    it("draws a body of only custom emoji large", () => {
      const { container, rerender } = render(
        <MessageBody body=":shipit::party-parrot: 🎉" workspaceId="w1" />,
      );
      expect(container.querySelector("[data-jumbomoji]")).not.toBeNull();
      expect(images(container)).toEqual([":shipit:", ":party-parrot:"]);
      expect(container.querySelector("img.custom-emoji")!.className).toMatch(
        /size-10/,
      );
      // An unknown name is text, so the body is no longer only emoji.
      rerender(<MessageBody body=":shipit: :nope:" workspaceId="w1" />);
      expect(container.querySelector("[data-jumbomoji]")).toBeNull();
    });

    it("leaves :name: in code as text", () => {
      const { container } = render(
        <MessageBody body={"`:shipit:` and\n```\n:shipit:\n```"} workspaceId="w1" />,
      );
      expect(images(container)).toEqual([]);
      expect(container.querySelector("code")).toHaveTextContent(":shipit:");
    });

    it("draws :name: inside emphasis", () => {
      const { container } = render(
        <MessageBody body="*:shipit:*" workspaceId="w1" />,
      );
      expect(container.querySelector("strong img.custom-emoji")).not.toBeNull();
    });
  });

  it("makes a person's mention a profile-card button inside a workspace", () => {
    render(<MessageBody body="hi @[minji](2) and @[channel](!channel)" workspaceId="w1" />);
    const chip = screen.getByRole("button", { name: "@minji" });
    expect(chip).toHaveAttribute("data-mention-user-id", "2");
    expect(chip).toHaveAttribute("aria-haspopup", "dialog");
    // `@channel` names no one: it stays a chip.
    expect(screen.queryByRole("button", { name: "@channel" })).toBeNull();
  });

  it("links a bare URL without its trailing punctuation", () => {
    render(<MessageBody body="see https://example.test/a." />);
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "https://example.test/a");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link.parentElement).toHaveTextContent("see https://example.test/a.");
  });

  it("renders markup as text", () => {
    const { container } = render(<MessageBody body="<b>bold</b>" />);
    expect(container.querySelector("b")).toBeNull();
    expect(screen.getByText("<b>bold</b>")).toBeInTheDocument();
  });

  it("does not link a javascript: URL", () => {
    render(<MessageBody body="javascript:alert(1)" />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("draws an ordinary mention as a neutral chip and mine as selected", () => {
    render(<MessageBody body="@[minji](2) and @[me](7)" me={7} />);
    expect(screen.getByText("@minji").className).toMatch(/bg-muted/);
    expect(screen.getByText("@minji").className).not.toMatch(/primary/);
    expect(screen.getByText("@me").className).toMatch(/bg-selected/);
    expect(screen.getByText("@me")).toHaveAttribute("data-mention-self", "true");
  });

  it("opens this app's own links in place through the router", () => {
    const url = `${window.location.origin}/w/w1/chat/c2?message=m9`;
    function Where() {
      const loc = useLocation();
      return <span data-testid="where">{loc.pathname + loc.search}</span>;
    }
    render(
      <MemoryRouter initialEntries={["/start"]}>
        <Routes>
          <Route path="*" element={<><MessageBody body={`see ${url}`} /><Where /></>} />
        </Routes>
      </MemoryRouter>,
    );
    const link = screen.getByRole("link");
    expect(link).not.toHaveAttribute("target");
    fireEvent.click(link);
    expect(screen.getByTestId("where")).toHaveTextContent("/w/w1/chat/c2?message=m9");
  });

  it("cuts the router basename off an in-app link before routing it", () => {
    vi.stubEnv("VITE_FRONTEND_BASENAME", "/app/");
    try {
      const url = `${window.location.origin}/app/w/w1/chat/c2`;
      function Where() {
        const loc = useLocation();
        return <span data-testid="where">{loc.pathname}</span>;
      }
      render(
        <MemoryRouter initialEntries={["/start"]}>
          <Routes>
            <Route path="*" element={<><MessageBody body={`see ${url}`} /><Where /></>} />
          </Routes>
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByRole("link"));
      expect(screen.getByTestId("where")).toHaveTextContent("/w/w1/chat/c2");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("leaves same-origin pages the router does not own to the browser", () => {
    const url = `${window.location.origin}/docs/guide/chat`;
    function Where() {
      const loc = useLocation();
      return <span data-testid="where">{loc.pathname}</span>;
    }
    render(
      <MemoryRouter initialEntries={["/start"]}>
        <Routes>
          <Route path="*" element={<><MessageBody body={`see ${url}`} /><Where /></>} />
        </Routes>
      </MemoryRouter>,
    );
    const link = screen.getByRole("link");
    expect(link).not.toHaveAttribute("target");
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    expect(screen.getByTestId("where")).toHaveTextContent("/start");
  });

  it("keeps a link out of the tab order when asked", () => {
    render(<MessageBody body="https://example.test" tabbable={false} />);
    expect(screen.getByRole("link")).toHaveAttribute("tabindex", "-1");
  });

  describe("markdown", () => {
    it("renders Slack-style formatting with semantic elements", () => {
      const { container } = render(
        <MessageBody body={"*bold* _it_ ~gone~ `x`\n## Plan"} />,
      );
      expect(container.querySelector("strong")).toHaveTextContent("bold");
      expect(container.querySelector("em")).toHaveTextContent("it");
      expect(container.querySelector("s")).toHaveTextContent("gone");
      expect(container.querySelector("code")).toHaveTextContent("x");
      const strongs = container.querySelectorAll("strong");
      expect(strongs[strongs.length - 1]).toHaveTextContent("Plan");
      expect(container.querySelector("h1, h2, h3")).toBeNull();
      expect(container.textContent).not.toContain("*");
    });

    it("renders lists, quotes and code blocks in a div root", () => {
      const { container } = render(
        <MessageBody body={"> quoted\n- a\n  - b\n3. c\n```ts\nconst a = 1\n```"} />,
      );
      const root = container.firstElementChild!;
      expect(root.tagName).toBe("DIV");
      expect(container.querySelector("blockquote")).toHaveTextContent("quoted");
      expect(container.querySelectorAll("ul li")).toHaveLength(2);
      expect(container.querySelector("ol")).toHaveAttribute("start", "3");
      const pre = screen.getByLabelText("Code, ts");
      expect(pre.tagName).toBe("PRE");
      expect(pre).toHaveTextContent("const a = 1");
      expect(container.querySelector("p pre, p ul, p blockquote")).toBeNull();
    });

    it("shows a mention inside code as text", () => {
      const { container } = render(<MessageBody body="`@[kim](7)`" />);
      expect(container.querySelector("[data-mention-user-id]")).toBeNull();
      expect(container.querySelector("code")).toHaveTextContent("@[kim](7)");
    });

    it("shows an external named link's host beside its label", () => {
      render(<MessageBody body="[docs](https://evil.test/a)" />);
      const link = screen.getByRole("link");
      expect(link).toHaveTextContent("docs");
      expect(link).toHaveAttribute("href", "https://evil.test/a");
      expect(link).toHaveAttribute("title", "https://evil.test/a");
      expect(link.parentElement).toHaveTextContent("docs · evil.test");
    });

    it("never renders HTML", async () => {
      const fs = await import("node:fs");
      const path = await import("node:path");
      const dir = path.resolve(__dirname, "../../../src/components/chat");
      for (const file of fs.readdirSync(dir)) {
        if (!/\.tsx?$/.test(file)) continue;
        const source = fs.readFileSync(path.join(dir, file), "utf8");
        expect(source, file).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
      }
    });

    it("copies a code block without its fences", async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText },
      });
      render(<MessageBody body={"```sh\nnpm i\nnpm t\n```"} />);
      fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
      expect(writeText).toHaveBeenCalledWith("npm i\nnpm t");
    });

    it("keeps code blocks and their copy button out of the tab order when asked", () => {
      render(<MessageBody body={"```\nx\n```"} tabbable={false} />);
      expect(screen.getByLabelText("Code")).toHaveAttribute("tabindex", "-1");
      expect(screen.getByRole("button", { name: "Copy code" })).toHaveAttribute(
        "tabindex",
        "-1",
      );
    });

    it("places the suffix at the end of a trailing paragraph", () => {
      const { container } = render(
        <MessageBody body="*hi*" suffix={<span>(edited)</span>} />,
      );
      expect(container.querySelector("p")).toHaveTextContent("hi (edited)");
    });

    it("places the suffix on its own line after a trailing block", () => {
      const { container } = render(
        <MessageBody body={"```\nx\n```"} suffix={<span>(edited)</span>} />,
      );
      const suffix = screen.getByText("(edited)");
      expect(container.querySelector("pre")).not.toContainElement(suffix);
      expect(suffix.closest("p")).not.toBeNull();
    });
  });

  describe("long bodies", () => {
    const saved = {
      scroll: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight"),
      client: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight"),
    };
    afterEach(() => {
      if (saved.scroll) Object.defineProperty(HTMLElement.prototype, "scrollHeight", saved.scroll);
      if (saved.client) Object.defineProperty(HTMLElement.prototype, "clientHeight", saved.client);
    });

    it("collapses past twelve lines behind Show more", () => {
      Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
        configurable: true,
        get: () => 600,
      });
      Object.defineProperty(HTMLElement.prototype, "clientHeight", {
        configurable: true,
        get: () => 240,
      });
      const body = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
      const { container } = render(<MessageBody body={body} />);
      const p = container.querySelector("p")!;
      expect(p.className).toMatch(/line-clamp-12/);
      const more = screen.getByRole("button", { name: "Show more" });
      expect(more).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(more);
      expect(p.className).not.toMatch(/line-clamp/);
      expect(screen.getByRole("button", { name: "Show less" })).toBeInTheDocument();
    });

    it("clamps a body with blocks by height, not line-clamp", () => {
      Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
        configurable: true,
        get: () => 600,
      });
      Object.defineProperty(HTMLElement.prototype, "clientHeight", {
        configurable: true,
        get: () => 240,
      });
      const body = `\`\`\`\n${Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n")}\n\`\`\``;
      const { container } = render(<MessageBody body={body} />);
      const root = container.firstElementChild!;
      expect(root.className).toMatch(/max-h-60/);
      expect(root.className).not.toMatch(/line-clamp/);
      fireEvent.click(screen.getByRole("button", { name: "Show more" }));
      expect(root.className).not.toMatch(/max-h-60/);
    });

    it("measures a short but tall code block", () => {
      Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
        configurable: true,
        get: () => 600,
      });
      Object.defineProperty(HTMLElement.prototype, "clientHeight", {
        configurable: true,
        get: () => 240,
      });
      render(<MessageBody body={"```\na\nb\nc\nd\ne\nf\ng\n```\n```\nh\n```"} />);
      expect(screen.getByRole("button", { name: "Show more" })).toBeInTheDocument();
    });

    it("leaves a short body alone", () => {
      render(<MessageBody body="short" />);
      expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    });
  });

  describe("document cards", () => {
    const ID = "0b6f3c2e-8a4d-4f1e-9c7b-2d5e6f708192";
    const ref = {
      documentId: ID,
      type: "sheet",
      title: "Q4 budget",
      anchor: {
        tabId: "t",
        rowId: "r",
        colId: "c",
        rowSpan: 2,
        colSpan: 3,
        label: "Sheet1!C3:E7",
      },
    };
    function Where() {
      const loc = useLocation();
      return <span data-testid="where">{loc.pathname + loc.search}</span>;
    }
    function renderRouted(body: string, refs = [ref]) {
      return render(
        <MemoryRouter initialEntries={["/start"]}>
          <Routes>
            <Route
              path="*"
              element={
                <>
                  <MessageBody body={body} refs={refs} channelId="c1" />
                  <Where />
                </>
              }
            />
          </Routes>
        </MemoryRouter>,
      );
    }

    it("leaves a picture's link plain: the image draws after the body", () => {
      const url = `${window.location.origin}/f/${ID}`;
      const image = { documentId: ID, type: "image", title: "shot.png", anchor: null };
      // With a thumbnail it is a picture: no chip, the link as written.
      const { unmount } = renderRouted(`look ${url}`, [
        { ...image, thumbnailVersion: "v1" } as never,
      ]);
      const link = screen.getByRole("link");
      expect(link).not.toHaveAttribute("data-document-card");
      expect(link).toHaveTextContent(url);
      unmount();

      // Without one yet, and a PDF with one, keep the chip.
      renderRouted(`look ${url}`, [image as never]);
      expect(screen.getByRole("link")).toHaveAttribute("data-document-card", ID);
      cleanup();
      renderRouted(`look ${url}`, [
        { ...image, type: "pdf", thumbnailVersion: "v1" } as never,
      ]);
      expect(screen.getByRole("link")).toHaveAttribute("data-document-card", ID);
    });

    it("draws nothing for a body that only links its pictures", () => {
      const url = `${window.location.origin}/f/${ID}`;
      const picture = {
        documentId: ID,
        type: "image",
        title: "shot.png",
        anchor: null,
        thumbnailVersion: "v1",
      };
      const { unmount } = renderRouted(` ${url} `, [picture as never]);
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.queryByText(url)).toBeNull();
      unmount();

      // Any other text keeps the body, link and all.
      renderRouted(`see ${url}`, [picture as never]);
      expect(screen.getByRole("link")).toHaveTextContent(url);
    });

    it("renders a resolved link as a card that opens the document with ?chat=", () => {
      const url = `${window.location.origin}/s/${ID}?at=${encodeAnchor(ref.anchor)}`;
      renderRouted(`look ${url}.`);
      const card = screen.getByRole("link");
      expect(card).toHaveAttribute("data-document-card", ID);
      expect(card).toHaveAttribute("title", url);
      expect(card).toHaveTextContent("Q4 budget");
      expect(card).toHaveTextContent("Sheet1!C3:E7");
      expect(card.querySelector("svg")?.getAttribute("class")).toMatch(
        /text-type-sheet/,
      );
      fireEvent.click(card);
      expect(screen.getByTestId("where")).toHaveTextContent(
        `/s/${ID}?chat=c1&at=${encodeAnchor(ref.anchor)}`,
      );
    });

    it("navigates to the anchor the server stored, not the body's ?at=", () => {
      // The body says one place, the stored (validated) anchor another: the
      // card is labelled from the stored one, so it must go there too.
      const other = encodeAnchor({ ...ref.anchor, tabId: "elsewhere", label: "Other!A1" });
      renderRouted(`${window.location.origin}/s/${ID}?at=${other}`);
      const card = screen.getByRole("link");
      expect(card).toHaveTextContent("Sheet1!C3:E7");
      fireEvent.click(card);
      expect(screen.getByTestId("where")).toHaveTextContent(
        `/s/${ID}?chat=c1&at=${encodeAnchor(ref.anchor)}`,
      );
    });

    it("drops an ?at= the server refused", () => {
      renderRouted(`${window.location.origin}/s/${ID}?at=garbage`, [
        { ...ref, anchor: null },
      ]);
      fireEvent.click(screen.getByRole("link"));
      expect(screen.getByTestId("where").textContent).toBe(`/s/${ID}?chat=c1`);
    });

    it("renders a root-relative path with a ref as a card, and leaves one without as text", () => {
      renderRouted(`/s/${ID}`);
      expect(screen.getByRole("link")).toHaveTextContent("Q4 budget");
      cleanup();
      renderRouted(`/s/${ID}`, []);
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.getByText(`/s/${ID}`)).toBeInTheDocument();
    });

    it("keeps a document link without a ref a plain link", () => {
      const url = `${window.location.origin}/s/${ID}`;
      renderRouted(url, []);
      const link = screen.getByRole("link");
      expect(link).not.toHaveAttribute("data-document-card");
      expect(link).toHaveTextContent(url);
    });

    it("cards only the link whose anchor the server stored when one document is linked twice", () => {
      const at = encodeAnchor(ref.anchor);
      const other = encodeAnchor({ ...ref.anchor, rowId: "r2", label: "Sheet1!A1" });
      const first = `${window.location.origin}/s/${ID}?at=${other}`;
      const second = `${window.location.origin}/s/${ID}?at=${at}`;
      // The server keeps one ref per document — here, the second link's.
      renderRouted(`${first} and ${second}`);
      const [a, b] = screen.getAllByRole("link");
      expect(a).not.toHaveAttribute("data-document-card");
      expect(a).toHaveTextContent(first);
      expect(b).toHaveAttribute("data-document-card", ID);
      fireEvent.click(a);
      expect(screen.getByTestId("where")).toHaveTextContent(
        `/s/${ID}?at=${other}`,
      );
    });

    it("cards the first of two links to one document when both share the anchor", () => {
      const url = `${window.location.origin}/s/${ID}?at=${encodeAnchor(ref.anchor)}`;
      renderRouted(`${url} again ${url}`);
      const [a, b] = screen.getAllByRole("link");
      expect(a).toHaveAttribute("data-document-card", ID);
      expect(b).not.toHaveAttribute("data-document-card");
    });

    it("compares anchors regardless of key order", () => {
      const { label, ...rest } = ref.anchor;
      const reordered = { label, ...rest };
      const url = `${window.location.origin}/s/${ID}?at=${encodeAnchor(ref.anchor)}`;
      renderRouted(`${window.location.origin}/s/${ID} then ${url}`, [
        { ...ref, anchor: reordered },
      ]);
      const [a, b] = screen.getAllByRole("link");
      expect(a).not.toHaveAttribute("data-document-card");
      expect(b).toHaveAttribute("data-document-card", ID);
    });

    it("cards a link in a list item, a quote and bold text", () => {
      const url = `${window.location.origin}/s/${ID}`;
      for (const body of [`- see ${url}`, `> see ${url}`, `*${url}*`]) {
        const { container } = renderRouted(body);
        expect(screen.getByRole("link")).toHaveAttribute("data-document-card", ID);
        expect(container.textContent).not.toContain("*");
        cleanup();
      }
    });

    it("cards a named link to a resolved document and drops its label", () => {
      renderRouted(`[my label](${window.location.origin}/s/${ID})`);
      const card = screen.getByRole("link");
      expect(card).toHaveAttribute("data-document-card", ID);
      expect(card).toHaveTextContent("Q4 budget");
      expect(screen.queryByText("my label")).toBeNull();
    });

    it("never cards a link inside code", () => {
      renderRouted(`\`${window.location.origin}/s/${ID}\``);
      expect(screen.queryByRole("link")).toBeNull();
    });

    it("does not card another origin's link even when the id matches", () => {
      renderRouted(`https://evil.test/s/${ID}`);
      expect(screen.getByRole("link")).not.toHaveAttribute("data-document-card");
    });

    // The path's left boundary used to be a lookbehind; these pin what it
    // decided now that the boundary character is matched and stepped over.
    it.each([
      ["at the start", `/s/${ID} first`, "", " first"],
      ["after a space", `see /s/${ID}`, "see ", ""],
      ["after a newline", `see\n/s/${ID}`, "see\n", ""],
      ["after an open paren", `see (/s/${ID}) here`, "see (", ") here"],
      ["after an angle bracket", `see </s/${ID}>`, "see <", ">"],
    ])("cards a bare path %s, keeping the text around it", (_, body, before, after) => {
      const { container } = renderRouted(body);
      const card = screen.getByRole("link");
      expect(card).toHaveAttribute("data-document-card", ID);
      const p = container.querySelector("p")!;
      expect(p.textContent).toBe(`${before}${card.textContent}${after}`);
    });

    it("cards two bare paths one space apart", () => {
      const ID2 = "1c7a4d3f-9b5e-4a2f-8d8c-3e6f70819203";
      renderRouted(`/s/${ID} /d/${ID2}`, [
        ref,
        { documentId: ID2, type: "doc", title: "Plan", anchor: null },
      ]);
      const cards = screen.getAllByRole("link");
      expect(cards.map((c) => c.getAttribute("data-document-card"))).toEqual([
        ID,
        ID2,
      ]);
    });

    it.each([
      ["glued to a word", `x/s/${ID}`],
      ["inside a longer path", `/a/s/${ID}`],
      ["followed by more id characters", `/s/${ID}0`],
    ])("leaves a bare path %s as text", (_, body) => {
      renderRouted(body);
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.getByText(body)).toBeInTheDocument();
    });
  });
});
