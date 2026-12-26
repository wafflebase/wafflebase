import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { CommentSheet } from "../CommentSheet";

/** Takes focus as it mounts, as the composer of a new comment does. */
function Composer() {
  return <textarea aria-label="composer" ref={(el) => el?.focus()} />;
}

const sheet = (children = <button>Reply</button>) => (
  <CommentSheet label="Comments" onClose={() => {}}>
    {children}
  </CommentSheet>
);

afterEach(() => document.querySelector("#opener")?.remove());

describe("CommentSheet focus", () => {
  it("moves to the sheet, not into it, and back on close", () => {
    const opener = document.createElement("button");
    opener.id = "opener";
    document.body.append(opener);
    opener.focus();

    const { unmount } = render(sheet());
    expect(screen.getByRole("dialog", { name: "Comments" })).toHaveFocus();

    unmount();
    expect(opener).toHaveFocus();
  });

  it("leaves focus with a composer that took it", () => {
    render(sheet(<Composer />));
    expect(screen.getByLabelText("composer")).toHaveFocus();
  });
});
