// @vitest-environment dom-free
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Document } from "@/types/documents";

const fetchDocument = vi.fn();
const fetchWithAuth = vi.fn();
const putShareCard = vi.fn();
const renderShareCard = vi.fn();
const canRenderShareCard = vi.fn();

vi.mock("@/api/documents", () => ({
  fetchDocument: (...a: unknown[]) => fetchDocument(...a),
}));
vi.mock("@/api/auth", () => ({
  fetchWithAuth: (...a: unknown[]) => fetchWithAuth(...a),
}));
vi.mock("@/api/share-card", () => ({
  putShareCard: (...a: unknown[]) => putShareCard(...a),
}));
vi.mock("@/lib/share-card", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/share-card")>()),
  renderShareCard: (...a: unknown[]) => renderShareCard(...a),
  canRenderShareCard: () => canRenderShareCard(),
}));

import { shareCardKey } from "@/lib/share-card";
import { syncShareCard } from "./share-card-sync";

function doc(overrides: Partial<Document> = {}): Document {
  return {
    id: "d1",
    title: "Q4 Review",
    type: "sheet",
    description: "",
    createdAt: "2026-01-01T00:00:00.000Z",
    workspaceId: "w1",
    thumbnailVersion: null,
    shareCardKey: null,
    ...overrides,
  };
}

const card = new Blob([new Uint8Array([1])], { type: "image/jpeg" });
const bitmap = { width: 800, height: 500, close: vi.fn() };

describe("syncShareCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    canRenderShareCard.mockReturnValue(true);
    renderShareCard.mockResolvedValue(card);
    putShareCard.mockResolvedValue(undefined);
    vi.stubGlobal("createImageBitmap", vi.fn(async () => bitmap));
  });

  it("draws layout D and uploads when the document has no card", async () => {
    fetchDocument.mockResolvedValue(doc());

    await expect(syncShareCard("d1")).resolves.toBe(true);

    expect(fetchWithAuth).not.toHaveBeenCalled();
    expect(renderShareCard).toHaveBeenCalledWith({
      title: "Q4 Review",
      type: "sheet",
      thumbnail: undefined,
    });
    expect(putShareCard).toHaveBeenCalledWith(
      "d1",
      card,
      shareCardKey("Q4 Review", "sheet", null),
    );
  });

  it("does nothing when the stored key matches", async () => {
    fetchDocument.mockResolvedValue(
      doc({ shareCardKey: shareCardKey("Q4 Review", "sheet", null) }),
    );

    await expect(syncShareCard("d1")).resolves.toBe(false);
    expect(renderShareCard).not.toHaveBeenCalled();
    expect(putShareCard).not.toHaveBeenCalled();
  });

  it("redraws when the stored key is stale, with the lg thumbnail", async () => {
    fetchDocument.mockResolvedValue(
      doc({ thumbnailVersion: "t2", shareCardKey: shareCardKey("Q4 Review", "sheet", "t1") }),
    );
    fetchWithAuth.mockResolvedValue({ ok: true, blob: async () => card });

    await expect(syncShareCard("d1")).resolves.toBe(true);

    expect(String(fetchWithAuth.mock.calls[0][0])).toMatch(
      /\/documents\/d1\/thumbnail\?size=lg&v=t2$/,
    );
    expect(renderShareCard.mock.calls[0][0].thumbnail).toBe(bitmap);
    expect(putShareCard.mock.calls[0][2]).toBe(shareCardKey("Q4 Review", "sheet", "t2"));
    expect(bitmap.close).toHaveBeenCalled();
  });

  it("skips, rather than drawing layout D, when the thumbnail cannot load", async () => {
    fetchDocument.mockResolvedValue(doc({ thumbnailVersion: "t1" }));
    fetchWithAuth.mockResolvedValue({ ok: false, status: 404 });

    await expect(syncShareCard("d1")).resolves.toBe(false);
    expect(putShareCard).not.toHaveBeenCalled();
  });

  it("does nothing against a backend that predates share cards", async () => {
    fetchDocument.mockResolvedValue(doc({ shareCardKey: undefined }));

    await expect(syncShareCard("d1")).resolves.toBe(false);
    expect(putShareCard).not.toHaveBeenCalled();
  });

  it("does nothing where a card cannot be drawn", async () => {
    canRenderShareCard.mockReturnValue(false);

    await expect(syncShareCard("d1")).resolves.toBe(false);
    expect(fetchDocument).not.toHaveBeenCalled();
  });
});
