// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DocsFieldsToggle } from "./docs-fields-slot";

afterEach(cleanup);

const open = (readOnly?: boolean) => {
  const onPressedChange = vi.fn();
  render(
    <TooltipProvider>
      <DocsFieldsToggle pressed={false} readOnly={readOnly} onPressedChange={onPressedChange} />
    </TooltipProvider>,
  );
  return onPressedChange;
};

describe("DocsFieldsToggle", () => {
  it("opens the panel", () => {
    const onPressedChange = open();
    fireEvent.click(screen.getByRole("button", { name: "Fill in form" }));
    expect(onPressedChange).toHaveBeenCalledWith(true);
  });

  it("offers a reader the list, not filling it in", () => {
    open(true);
    expect(screen.getByRole("button", { name: "Form fields" })).toBeTruthy();
  });
});
