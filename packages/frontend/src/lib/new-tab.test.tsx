import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { newTabProps } from "./new-tab";

const marker = window as { __WAFFLEBASE_DESKTOP__?: unknown };

function mount() {
  render(
    <MemoryRouter initialEntries={["/q/1"]}>
      <Routes>
        <Route
          path="/q/:id"
          element={
            <Link to={`${window.location.origin}/r/abc`} {...newTabProps()}>
              Preview
            </Link>
          }
        />
        <Route path="/r/:id" element={<p>The form</p>} />
      </Routes>
    </MemoryRouter>,
  );
  return screen.getByRole("link", { name: "Preview" });
}

afterEach(() => {
  delete marker.__WAFFLEBASE_DESKTOP__;
});

describe("newTabProps", () => {
  it("opens a new tab in a browser", () => {
    expect(mount()).toHaveAttribute("target", "_blank");
  });

  it("navigates in place in the iOS app, from an absolute URL too", () => {
    marker.__WAFFLEBASE_DESKTOP__ = { platform: "ios" };
    fireEvent.click(mount());
    expect(screen.getByText("The form")).toBeInTheDocument();
  });
});
