import { render as rtlRender, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/api/http-error";

const resolveShareLink = vi.fn();

vi.mock("@/api/share-links", () => ({
  resolveShareLink: (token: string) => resolveShareLink(token),
}));
vi.mock("@/components/theme-provider", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));

const { DemoSection } = await import("../demo-section");

function render(ui: ReactElement) {
  return rtlRender(ui, { wrapper: MemoryRouter });
}

beforeEach(() => {
  resolveShareLink.mockReset();
});

describe("DemoSection", () => {
  // The demo sits right under the hero: appearing only after the check
  // resolved pushed every later section down on wafflebase.io, where the
  // check always succeeds. It holds its place while checking instead.
  it("renders the demo while the demo documents are being checked", () => {
    resolveShareLink.mockReturnValue(new Promise(() => {}));
    render(<DemoSection />);
    expect(screen.getByText("Try it live")).toBeInTheDocument();
  });

  it("renders the live demo once every demo document resolves", async () => {
    resolveShareLink.mockResolvedValue({ documentId: "d", role: "viewer" });
    render(<DemoSection />);
    expect(await screen.findByText("Try it live")).toBeInTheDocument();
    expect(screen.getByTitle("Wafflebase live demo spreadsheet")).toBeTruthy();
    expect(resolveShareLink).toHaveBeenCalledTimes(3);
  });

  // A self-hosted install has none of wafflebase.io's demo documents, and the
  // frame used to open on "Share link not found" instead.
  it("hides the whole section when a demo document does not resolve", async () => {
    resolveShareLink
      .mockResolvedValueOnce({ documentId: "d", role: "viewer" })
      .mockRejectedValueOnce(new HttpError("Share link not found", 404))
      .mockResolvedValueOnce({ documentId: "d", role: "viewer" });
    const { container } = render(<DemoSection />);
    await waitFor(() => expect(resolveShareLink).toHaveBeenCalledTimes(3));
    // Let the rejection settle.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByText("Try it live")).toBeNull();
  });

  // The page has already scrolled to `/#features` by then, and the collapse
  // moves that section up from under it.
  it("goes back to the section the URL names once it hides", async () => {
    resolveShareLink.mockRejectedValue(new HttpError("Share link not found", 404));
    const original = Element.prototype.scrollIntoView;
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    window.history.replaceState(null, "", "/#features");
    try {
      render(
        <>
          <DemoSection />
          <section id="features" />
        </>,
      );
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
      expect(scrollIntoView.mock.contexts[0]).toHaveAttribute("id", "features");
    } finally {
      Element.prototype.scrollIntoView = original;
      window.history.replaceState(null, "", "/");
    }
  });

  it("offers no copy while the demo documents are being checked", () => {
    resolveShareLink.mockReturnValue(new Promise(() => {}));
    render(<DemoSection />);
    expect(
      screen.queryByRole("link", { name: "Copy to my workspace" }),
    ).toBeNull();
  });

  // The copy goes through /demo/copy, which is behind PrivateRoute, so a
  // signed-out visitor signs in and comes back with the token intact.
  it("links the copy action to the active tab's demo token", async () => {
    resolveShareLink.mockResolvedValue({ documentId: "d", role: "viewer" });
    render(<DemoSection />);
    const link = await screen.findByRole("link", {
      name: "Copy to my workspace",
    });
    const sheetToken = resolveShareLink.mock.calls[0][0] as string;
    const docToken = resolveShareLink.mock.calls[1][0] as string;
    expect(link).toHaveAttribute(
      "href",
      `/demo/copy?token=${encodeURIComponent(sheetToken)}`,
    );

    await userEvent.click(screen.getByRole("tab", { name: /Doc/ }));
    expect(
      screen.getByRole("link", { name: "Copy to my workspace" }),
    ).toHaveAttribute("href", `/demo/copy?token=${encodeURIComponent(docToken)}`);
  });
});
