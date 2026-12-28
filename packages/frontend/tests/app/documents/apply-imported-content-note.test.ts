// @vitest-environment dom-free
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The note branch against the SDK's real `Document` and `Text`; only the
 * client is faked. A `Text` from the wrong SDK copy is stored as a plain
 * object, which a mocked document could not show.
 */
type Root = Record<string, unknown>;
type RealDoc = {
  getKey(): string;
  getRoot(): Root & { content: { edit: unknown } };
  update(fn: (root: Root) => void): void;
  getDocSize(): { gc: { data: number } };
};

const h = vi.hoisted(() => ({
  /** Every attach joins this one document, as the server would. */
  doc: null as unknown,
  detach: vi.fn(async () => {}),
  deactivate: vi.fn(async () => {}),
}));

vi.mock("@yorkie-js/sdk", async (importOriginal) => {
  const real = await importOriginal<typeof import("@yorkie-js/sdk")>();
  return {
    ...real,
    Document: function (key: string) {
      return (h.doc ??= new real.Document(key));
    },
    Client: function () {
      return {
        activate: async () => {},
        // The SDK seeds only the root keys the document does not have yet.
        attach: async (doc: RealDoc, opts: { initialRoot: Root }) => {
          doc.update((root) => {
            for (const [key, value] of Object.entries(opts.initialRoot)) {
              if (root[key] === undefined) root[key] = value;
            }
          });
        },
        detach: h.detach,
        deactivate: h.deactivate,
      };
    },
  };
});
vi.mock("@/api/auth", () => ({ fetchYorkieToken: vi.fn(async () => "tok") }));

import { applyImportedContent } from "@/app/documents/apply-imported-content";

const doc = () => h.doc as RealDoc;

describe("applyImportedContent: note", () => {
  beforeEach(() => {
    h.doc = null;
    vi.clearAllMocks();
  });

  it("writes the markdown as one Yorkie Text under the note's key", async () => {
    await applyImportedContent("n1", { type: "note", markdown: "# 제목\n\n- a\n" });

    expect(doc().getKey()).toBe("note-n1");
    expect(Object.keys(doc().getRoot())).toEqual(["content"]);
    expect(typeof doc().getRoot().content.edit).toBe("function");
    expect(String(doc().getRoot().content)).toBe("# 제목\n\n- a\n");
    expect(h.detach).toHaveBeenCalledTimes(1);
    expect(h.deactivate).toHaveBeenCalledTimes(1);
  });

  it("seeds an empty Text for an empty file", async () => {
    await applyImportedContent("n2", { type: "note", markdown: "" });
    expect(typeof doc().getRoot().content.edit).toBe("function");
    expect(String(doc().getRoot().content)).toBe("");
  });

  it("leaves the same text, and no tombstone, when applied again", async () => {
    const content = { type: "note", markdown: "hello" } as const;
    await applyImportedContent("n3", content);
    await applyImportedContent("n3", content);
    expect(String(doc().getRoot().content)).toBe("hello");
    expect(doc().getDocSize().gc.data).toBe(0);
  });

  it("keeps what someone wrote between a failed import and its retry", async () => {
    const content = { type: "note", markdown: "original" } as const;
    h.detach.mockRejectedValueOnce(new Error("offline"));
    await expect(applyImportedContent("n4", content)).rejects.toThrow("offline");
    doc().update((root) => {
      (root.content as { edit(from: number, to: number, text: string): void })
        .edit(8, 8, " edited");
    });

    const result = await applyImportedContent("n4", content);
    expect(String(doc().getRoot().content)).toBe("original edited");
    expect(result.keptExisting).toBe(true);
  });
});
