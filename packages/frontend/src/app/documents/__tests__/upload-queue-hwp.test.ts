// @vitest-environment dom-free
import { describe, it, expect, beforeEach, vi } from "vitest";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import * as q from "@/app/documents/upload-queue";

function file(name: string): File {
  return new File([new Uint8Array([1])], name);
}
const flush = () => new Promise((r) => setTimeout(r, 0));

/** An error shaped like the docs engine's `HwpImportError`. */
function hwpError(code: string): Error {
  const err = new Error(`developer text for ${code}`) as Error & {
    code: string;
  };
  err.name = "HwpImportError";
  err.code = code;
  return err;
}

type Report = { hasNotices(): boolean; summary(): string };

function makeDeps(importHwpFile: (f: File) => Promise<unknown>) {
  return {
    importDocx: vi.fn(async (f: File) => ({ doc: { blocks: [] }, fileName: f.name })),
    importHwpFile: vi.fn(importHwpFile),
    createDoc: vi.fn(async (_ws: unknown, p: { title: string; type: string }) => ({
      id: "d-" + p.title,
      title: p.title,
      type: p.type,
    })),
    getDocumentPath: () => "/p",
    applyContent: vi.fn(async () => {}),
  };
}

async function run(name: string, deps: ReturnType<typeof makeDeps>) {
  const [item] = q.enqueue([file(name)], "ws1");
  q.startUploads(undefined, deps as never);
  for (let i = 0; i < 4; i++) await flush();
  return q.getSnapshot().find((i) => i.id === item.id)!;
}

function cleanImport(
  report: Report = { hasNotices: () => false, summary: () => "clean" },
) {
  return async (f: File) => ({
    doc: { blocks: [{ id: "hwp" }] },
    report,
    fileName: f.name,
  });
}

describe("upload-queue Hangul import", () => {
  beforeEach(() => q.__resetForTest());

  it.each(["보고서.hwp", "Report.HWPX"])(
    "routes %s to the Hangul importer, not the DOCX one",
    async (name) => {
      const deps = makeDeps(cleanImport());
      const current = await run(name, deps);

      expect(current.status).toBe("done");
      expect(current.warning).toBeUndefined();
      expect(deps.importHwpFile).toHaveBeenCalledWith(
        expect.any(File),
        expect.any(Function),
      );
      expect(deps.importDocx).not.toHaveBeenCalled();
      const title = name.slice(0, name.lastIndexOf("."));
      expect(deps.createDoc).toHaveBeenCalledWith(
        "ws1",
        expect.objectContaining({ title, type: "doc" }),
      );
      expect(deps.applyContent).toHaveBeenCalledWith(`d-${title}`, {
        type: "doc",
        document: { blocks: [{ id: "hwp" }] },
      });
    },
  );

  it("keeps .docx on the DOCX importer", async () => {
    const deps = makeDeps(cleanImport());
    await run("spec.docx", deps);
    expect(deps.importDocx).toHaveBeenCalled();
    expect(deps.importHwpFile).not.toHaveBeenCalled();
  });

  it("surfaces a lossy import's report summary as the row warning", async () => {
    const deps = makeDeps(
      cleanImport({ hasNotices: () => true, summary: () => "2 equations as text" }),
    );
    expect((await run("a.hwp", deps)).warning).toBe("2 equations as text");
  });

  it.each([
    ["encrypted", "Password-protected Hangul documents can't be imported. Remove the password in Hangul, then upload again."],
    ["invalid", "This file isn't a readable Hangul (.hwp/.hwpx) document. It may be damaged."],
    ["limit", "This Hangul document is too large or complex to import. Split it into smaller files in Hangul, then upload them."],
    ["unsupported", "This Hangul file version isn't supported. Save it as .hwpx in Hangul, then upload again."],
  ])("maps a %s HwpImportError to a friendly reason", async (code, reason) => {
    const deps = makeDeps(async () => {
      throw hwpError(code);
    });
    const current = await run("x.hwp", deps);
    expect(current.status).toBe("error");
    expect(current.reason).toBe(reason);
    // Refused before any document exists: nothing to orphan.
    expect(deps.createDoc).not.toHaveBeenCalled();
  });

  it("explains an encrypted file in Korean", async () => {
    setLocale("ko");
    try {
      const deps = makeDeps(async () => {
        throw hwpError("encrypted");
      });
      expect((await run("x.hwp", deps)).reason).toBe(
        "암호가 걸린 한글 문서는 가져올 수 없습니다. 한글에서 암호를 해제한 뒤 다시 올려 주세요.",
      );
    } finally {
      setLocale(DEFAULT_LOCALE);
    }
  });
});
