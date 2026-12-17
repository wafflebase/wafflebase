import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import { FolderBreadcrumb } from "@/app/documents/folder-breadcrumb";
import { TYPE_META, typeMeta } from "@/app/documents/document-type-meta";
import { CREATE_ITEMS } from "@/app/documents/create-items";
import { formatRelativeTime } from "@/app/documents/document-list-utils";
import { summarizeImport } from "@/app/documents/miro-import-summary";
import type { Folder } from "@/types/documents";

/**
 * The documents area in Korean. Module-level tables (type labels, the New
 * menu entries) are read at render time, so switching the locale after the
 * modules loaded must still change what they say.
 */
describe("documents in Korean", () => {
  afterEach(() => setLocale(DEFAULT_LOCALE));

  it("names the workspace root 홈 in the breadcrumb", () => {
    setLocale("ko");
    const folders = [
      { id: "f-1", name: "Reports", parentId: null, authorID: null, createdAt: "" },
    ] as Folder[];
    render(
      <FolderBreadcrumb folders={folders} folderId="f-1" onNavigate={vi.fn()} />,
    );
    expect(screen.getByRole("button", { name: "홈" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "폴더 경로" })).toBeTruthy();
  });

  it("reads type labels and New-menu entries in the active language", () => {
    expect(TYPE_META.sheet.label).toBe("Sheets");
    setLocale("ko");
    expect(TYPE_META.sheet.label).toBe("스프레드시트");
    expect(typeMeta("not-a-type").label).toBe("파일");
    const doc = CREATE_ITEMS.find((item) => item.type === "doc")!;
    expect(doc.label).toBe("새 문서");
    // The persisted title follows the creator's language.
    expect(doc.title).toBe("새 문서");
  });

  it("formats relative dates with the Korean date-fns locale", () => {
    setLocale("ko");
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    expect(formatRelativeTime(twoDaysAgo.toISOString())).toMatch(/전$/);
  });

  it("words the Miro import summary in Korean", () => {
    setLocale("ko");
    expect(
      summarizeImport({ skipped: { embed: 2 }, notes: [] }),
    ).toBe("embed 2개 건너뜀");
  });
});
