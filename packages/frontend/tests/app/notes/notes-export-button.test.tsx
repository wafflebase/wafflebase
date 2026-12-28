import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import { SiteHeader } from "@/components/site-header";
import { TooltipProvider } from "@/components/ui/tooltip";

const h = vi.hoisted(() => ({ mobile: false, downloadBlob: vi.fn() }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => h.mobile }));
vi.mock("@/components/ui/sidebar", () => ({ SidebarTrigger: () => null }));
vi.mock("@/components/notifications/notification-bell", () => ({
  NotificationBell: () => null,
}));
vi.mock("@/components/sync-status/sync-status-chip", () => ({
  SyncStatusChip: () => null,
}));
vi.mock("@/app/docs/export-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/docs/export-utils")>()),
  downloadBlob: h.downloadBlob,
}));

import { NotesExportButton } from "@/app/notes/notes-export-button";

function renderButton(
  getText: (() => string) | null,
  title: string | undefined = "Plan",
) {
  return render(
    <TooltipProvider>
      <NotesExportButton editor={getText && { getText }} title={title} />
    </TooltipProvider>,
  );
}

// Radix opens on the full pointer sequence, not on a synthetic click.
function openMenu() {
  const trigger = screen.getByLabelText("Export note");
  for (const type of ["pointerdown", "pointerup", "click"]) {
    fireEvent(
      trigger,
      new PointerEvent(type, { bubbles: true, cancelable: true, button: 0 }),
    );
  }
}

async function exportMarkdown() {
  openMenu();
  fireEvent.click(await screen.findByText("Markdown (.md)"));
}

function blobBytes(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

describe("NotesExportButton", () => {
  beforeEach(() => {
    h.mobile = false;
    h.downloadBlob.mockReset();
  });
  afterEach(() => {
    setLocale(DEFAULT_LOCALE);
    vi.restoreAllMocks();
  });

  it("downloads the text the editor holds when the entry is picked", async () => {
    const success = vi.spyOn(toast, "success").mockReturnValue("t");
    let text = "before";
    renderButton(() => text);
    text = "# 제목\n\n- [ ] done\n";
    await exportMarkdown();

    const [blob, name] = h.downloadBlob.mock.calls[0] as [Blob, string];
    expect(name).toBe("Plan.md");
    expect(blob.type).toBe("text/markdown;charset=utf-8");
    // Exactly the UTF-8 bytes: no BOM, nothing appended.
    expect(Array.from(await blobBytes(blob))).toEqual(
      Array.from(new TextEncoder().encode(text)),
    );
    expect(success).toHaveBeenCalledWith('Exported "Plan"');
  });

  it("does not double the extension of a note titled like a file", async () => {
    renderButton(() => "x", "README.md");
    await exportMarkdown();
    expect(h.downloadBlob.mock.calls[0][1]).toBe("README.md");
  });

  it("toasts a failure without the developer text", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const error = vi.spyOn(toast, "error").mockReturnValue("t");
    h.downloadBlob.mockImplementation(() => {
      throw new Error("disk on fire");
    });
    renderButton(() => "x");
    await exportMarkdown();
    expect(error).toHaveBeenCalledWith('Couldn\'t export "Plan". Try again.');
  });

  it("is disabled until the editor mounts", () => {
    renderButton(null);
    expect(screen.getByLabelText("Export note")).toBeDisabled();
  });

  it("names itself in Korean", () => {
    setLocale("ko");
    renderButton(() => "x");
    expect(screen.getByLabelText("노트 내보내기")).toBeTruthy();
  });

  it("is a labelled row of the phone header's More menu", async () => {
    h.mobile = true;
    render(
      <TooltipProvider>
        <SiteHeader
          title="Plan"
          actions={{
            export: <NotesExportButton editor={{ getText: () => "x" }} title="Plan" />,
          }}
        />
      </TooltipProvider>,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "More document actions" }),
    );
    const group = await screen.findByRole("group", { name: "Export" });
    await userEvent.click(
      within(group).getByRole("menuitem", { name: "Markdown (.md)" }),
    );
    expect(h.downloadBlob).toHaveBeenCalledTimes(1);
  });
});
