import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomEmojiDto } from "@/api/chat-emoji";
import { HttpError } from "@/api/http-error";
import type { ImageCodec } from "@/app/spreadsheet/image-downscale";
import { chatKeys } from "@/components/chat/chat-cache";
import CustomEmojiDialog from "@/components/chat/custom-emoji-dialog";
import {
  emojiNameError,
  emojiNameFromFilename,
  emojiSizeError,
  emojiTypeError,
  fitWithin,
  prepareEmojiImage,
  shouldDownscale,
} from "@/components/chat/custom-emoji-upload";

const uploadCustomEmoji =
  vi.fn<
    (w: string, name: string, file: Blob, filename?: string) => Promise<CustomEmojiDto>
  >();
vi.mock("@/api/chat-emoji", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/chat-emoji")>()),
  fetchCustomEmoji: () => new Promise(() => {}),
  uploadCustomEmoji: (w: string, n: string, f: Blob, fn?: string) =>
    uploadCustomEmoji(w, n, f, fn),
}));

const SHIPIT: CustomEmojiDto = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "shipit",
  url: "/api/v1/workspaces/w1/images/a.png",
  createdBy: { id: 1, username: "me" },
  createdAt: "2026-12-01T00:00:00.000Z",
};

describe("emoji name and file rules", () => {
  it("prefills a name from the filename", () => {
    expect(emojiNameFromFilename("Ship It!.png")).toBe("ship-it");
    expect(emojiNameFromFilename("party_parrot.GIF")).toBe("party_parrot");
    expect(emojiNameFromFilename("  ✨ Hello  World ✨.webp")).toBe("hello-world");
    expect(emojiNameFromFilename(`${"a".repeat(40)}.png`)).toBe("a".repeat(32));
    // A cut that lands on a separator does not end the name with one.
    expect(emojiNameFromFilename(`${"a".repeat(31)} b.png`)).toBe("a".repeat(31));
  });

  it("checks the pattern and the names the workspace has", () => {
    const taken = new Map([["shipit", SHIPIT]]);
    expect(emojiNameError("parrot", taken)).toBeNull();
    expect(emojiNameError("a", taken)).toMatch(/2 to 32/);
    expect(emojiNameError("Ship", taken)).toMatch(/lowercase/);
    expect(emojiNameError("shipit", taken)).toBe(
      ":shipit: is already in this workspace.",
    );
  });

  it("accepts PNG, GIF and WebP up to 256 KB", () => {
    expect(emojiTypeError(new Blob([], { type: "image/png" }))).toBeNull();
    expect(emojiTypeError(new Blob([], { type: "image/jpeg" }))).toMatch(/PNG/);
    expect(emojiSizeError(new Blob([new Uint8Array(256 * 1024)]))).toBeNull();
    expect(
      emojiSizeError(new Blob([new Uint8Array(256 * 1024 + 1)])),
    ).toMatch(/256 KB/);
  });

  it("shrinks only a still image larger than 128 px, keeping its shape", () => {
    expect(shouldDownscale(128, 128, false)).toBe(false);
    expect(shouldDownscale(129, 64, false)).toBe(true);
    expect(shouldDownscale(512, 512, true)).toBe(false);
    expect(fitWithin(512, 256)).toEqual({ width: 128, height: 64 });
    expect(fitWithin(64, 32)).toEqual({ width: 64, height: 32 });
  });
});

describe("prepareEmojiImage", () => {
  const codec = (width: number, height: number) => {
    const encode = vi.fn<ImageCodec["encode"]>(async () =>
      new Blob(["small"], { type: "image/png" }),
    );
    return {
      encode,
      codec: { decode: async () => ({ width, height }), encode } as ImageCodec,
    };
  };
  // A still PNG: signature, then an IHDR chunk and an IDAT, no acTL.
  const stillPng = () => {
    const bytes = new Uint8Array(8 + 12 + 13 + 12);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const view = new DataView(bytes.buffer);
    view.setUint32(8, 13);
    bytes.set([...("IHDR" as string)].map((c) => c.charCodeAt(0)), 12);
    view.setUint32(8 + 12 + 13, 0);
    bytes.set([...("IDAT" as string)].map((c) => c.charCodeAt(0)), 8 + 12 + 13 + 4);
    return new File([bytes], "Big Logo.png", { type: "image/png" });
  };

  it("redraws a large still PNG to fit 128 × 128, as PNG", async () => {
    const { codec: c, encode } = codec(512, 256);
    const out = await prepareEmojiImage(stillPng(), c);
    expect(encode).toHaveBeenCalledWith(expect.anything(), 128, 64, "image/png", 1);
    expect(out.name).toBe("Big Logo.png");
    expect(out.type).toBe("image/png");
    expect(out.size).toBe("small".length);
  });

  it("leaves a small PNG alone", async () => {
    const { codec: c, encode } = codec(64, 64);
    const file = stillPng();
    expect(await prepareEmojiImage(file, c)).toBe(file);
    expect(encode).not.toHaveBeenCalled();
  });

  it("sends a GIF as is, to keep its animation", async () => {
    const { codec: c, encode } = codec(512, 512);
    const gif = new File(["GIF89a"], "dance.gif", { type: "image/gif" });
    expect(await prepareEmojiImage(gif, c)).toBe(gif);
    expect(encode).not.toHaveBeenCalled();
  });
});

describe("CustomEmojiDialog", () => {
  let created: string[];
  beforeEach(() => {
    created = [];
    uploadCustomEmoji.mockReset();
    vi.stubGlobal(
      "URL",
      Object.assign(URL, {
        createObjectURL: vi.fn(() => {
          created.push("blob:x");
          return "blob:x";
        }),
        revokeObjectURL: vi.fn(),
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  function renderDialog() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(chatKeys.customEmoji("w1"), [SHIPIT]);
    const onOpenChange = vi.fn();
    render(
      <QueryClientProvider client={qc}>
        <CustomEmojiDialog workspaceId="w1" open onOpenChange={onOpenChange} />
      </QueryClientProvider>,
    );
    return { qc, onOpenChange };
  }
  const choose = (file: File) =>
    fireEvent.change(screen.getByLabelText("Image"), {
      target: { files: [file] },
    });

  it("prefills the name from the file and previews it", async () => {
    renderDialog();
    choose(new File(["GIF89a"], "Party Parrot.gif", { type: "image/gif" }));
    // The name, preview and Add settle after the file is read; under a
    // loaded test run they can land in separate ticks.
    await waitFor(() => {
      expect(screen.getByLabelText("Name")).toHaveValue("party-parrot");
      expect(created).toHaveLength(1);
      expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    });
  });

  it("flags a name the workspace has, and a file it cannot take", async () => {
    renderDialog();
    choose(new File(["x"], "photo.jpg", { type: "image/jpeg" }));
    expect(await screen.findByText("Use a PNG, GIF or WebP image.")).toBeTruthy();

    choose(new File(["GIF89a"], "shipit.gif", { type: "image/gif" }));
    expect(
      await screen.findByText(":shipit: is already in this workspace."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
  });

  it("uploads, adds the emoji to the list, and closes", async () => {
    const parrot = { ...SHIPIT, id: "22222222-2222-4222-8222-222222222222", name: "parrot" };
    uploadCustomEmoji.mockResolvedValue(parrot);
    const { qc, onOpenChange } = renderDialog();
    choose(new File(["GIF89a"], "parrot.gif", { type: "image/gif" }));
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("parrot"));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(uploadCustomEmoji).toHaveBeenCalledWith(
      "w1",
      "parrot",
      expect.any(File),
      "parrot.gif",
    );
    expect(
      qc.getQueryData<CustomEmojiDto[]>(chatKeys.customEmoji("w1"))?.map((e) => e.name),
    ).toEqual(["parrot", "shipit"]);
  });

  it("shows the server's refusal inline", async () => {
    uploadCustomEmoji.mockRejectedValue(
      new HttpError("That name is a standard emoji.", 400),
    );
    const { onOpenChange } = renderDialog();
    choose(new File(["GIF89a"], "smile.gif", { type: "image/gif" }));
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("smile"));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "That name is a standard emoji.",
    );
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });
});
