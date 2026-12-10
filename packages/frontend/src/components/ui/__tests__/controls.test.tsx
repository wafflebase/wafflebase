import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Checkbox } from "../checkbox";
import { Dialog, DialogContent, DialogTitle } from "../dialog";
import { RadioGroup, RadioGroupItem } from "../radio-group";
import { Table, TableBody, TableCell, TableRow } from "../table";

describe("Checkbox", () => {
  it("shows a dash, not a check, when indeterminate", () => {
    render(<Checkbox checked="indeterminate" aria-label="Select all" />);
    const box = screen.getByRole("checkbox", { name: "Select all" });
    expect(box).toHaveAttribute("data-state", "indeterminate");
    // Both icons mount; the group variant shows the minus and hides the check.
    expect(box.querySelector(".lucide-minus")?.getAttribute("class")).toContain(
      "group-data-[state=indeterminate]/checkbox:block",
    );
    expect(box.querySelector(".lucide-check")?.getAttribute("class")).toContain(
      "group-data-[state=indeterminate]/checkbox:hidden",
    );
  });

  // An unchecked box has no in-flow content, so riding on its own baseline
  // drops it below the text in WebKit. text-bottom alignment ignores it.
  it("aligns independently of its own baseline and edges at control contrast", () => {
    render(<Checkbox aria-label="Pick" />);
    const box = screen.getByRole("checkbox", { name: "Pick" });
    expect(box.className).toContain("align-text-bottom");
    expect(box.className).toContain("border-input-border");
    // A widened hit area would overlap neighbours in dense lists; callers
    // with room add their own.
    expect(box.className).not.toContain("after:");
  });
});

describe("RadioGroupItem", () => {
  it("shares the checkbox's alignment and control edge", () => {
    render(
      <RadioGroup aria-label="Unit">
        <RadioGroupItem value="in" aria-label="Inches" />
      </RadioGroup>,
    );
    const item = screen.getByRole("radio", { name: "Inches" });
    expect(item.className).toContain("align-text-bottom");
    expect(item.className).toContain("border-input-border");
  });
});

describe("TableRow", () => {
  it("marks a selected row with the butter wash, not the hover wash", () => {
    render(
      <Table>
        <TableBody>
          <TableRow data-state="selected">
            <TableCell>Row</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    const row = screen.getByRole("row");
    expect(row.className).toContain("data-[state=selected]:bg-selected");
    expect(row.className).not.toContain("data-[state=selected]:bg-muted");
  });
});

describe("DialogContent", () => {
  it("renders the corner close button by default", () => {
    render(
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Title</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("drops it with showCloseButton={false}", () => {
    render(
      <Dialog open>
        <DialogContent showCloseButton={false} aria-describedby={undefined}>
          <DialogTitle>Title</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });
});
