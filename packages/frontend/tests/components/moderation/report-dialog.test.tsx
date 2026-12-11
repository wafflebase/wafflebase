import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { HttpError } from "@/api/http-error";
import {
  REPORT_SENT,
  ReportDialog,
} from "@/components/moderation/report-dialog";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

function renderDialog(onSubmit = vi.fn(() => Promise.resolve())) {
  const onOpenChange = vi.fn();
  render(
    <ReportDialog
      open
      onOpenChange={onOpenChange}
      noun="message"
      onSubmit={onSubmit}
    />,
  );
  return { onSubmit, onOpenChange };
}

describe("ReportDialog", () => {
  it("needs a reason before it can be sent", () => {
    renderDialog();
    expect(screen.getByRole("heading", { name: "Report message" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Report" })).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Harassment or bullying" }));
    expect(screen.getByRole("button", { name: "Report" })).toBeEnabled();
  });

  it("offers every reason", () => {
    renderDialog();
    for (const label of [
      "Spam",
      "Harassment or bullying",
      "Hate speech",
      "Sexual content",
      "Violence or threats",
      "Something else",
    ]) {
      expect(screen.getByRole("radio", { name: label })).toBeInTheDocument();
    }
  });

  it("sends the reason and the trimmed note, thanks, and closes", async () => {
    const { onSubmit, onOpenChange } = renderDialog();
    fireEvent.click(screen.getByRole("radio", { name: "Spam" }));
    fireEvent.change(screen.getByLabelText("Anything else? (optional)"), {
      target: { value: "  buy now links  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(onSubmit).toHaveBeenCalledWith({
      reason: "spam",
      note: "buy now links",
    });
    expect(toast.success).toHaveBeenCalledWith(REPORT_SENT);
  });

  it("leaves out an empty note", async () => {
    const { onSubmit } = renderDialog();
    fireEvent.click(screen.getByRole("radio", { name: "Something else" }));
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ reason: "other" }));
  });

  it("stays open and says why when the server refuses", async () => {
    const { onOpenChange } = renderDialog(
      vi.fn(() => Promise.reject(new HttpError("Message not found", 404))),
    );
    fireEvent.click(screen.getByRole("radio", { name: "Spam" }));
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Message not found"),
    );
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });
});
