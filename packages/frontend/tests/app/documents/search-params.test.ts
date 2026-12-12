// @vitest-environment dom-free
import { describe, expect, it } from "vitest";

import {
  openFolder,
  readSearchParams,
  setPage,
  setQuery,
  setScope,
} from "@/app/documents/search-params";

const params = (s: string) => new URLSearchParams(s);

describe("documents page search params", () => {
  it("reads the folder, query and scope, defaulting to everywhere", () => {
    expect(readSearchParams(params(""))).toEqual({
      folderId: null,
      query: "",
      scope: "all",
      pageIndex: 0,
    });
    expect(readSearchParams(params("folder=f1&q=plan&in=folder"))).toEqual({
      folderId: "f1",
      query: "plan",
      scope: "folder",
      pageIndex: 0,
    });
    expect(readSearchParams(params("in=bogus")).scope).toBe("all");
  });

  it("replaces the entry while typing and keeps the folder and other params", () => {
    const { next, replace } = setQuery(params("folder=f1&view=x"), "회의");
    expect(replace).toBe(true);
    expect(next.get("q")).toBe("회의");
    expect(next.get("folder")).toBe("f1");
    expect(next.get("view")).toBe("x");
  });

  it("drops the scope with the query, returning to the folder", () => {
    const { next } = setQuery(params("folder=f1&q=plan&in=folder"), "");
    expect(next.toString()).toBe("folder=f1");
  });

  it("toggles the scope in place", () => {
    const narrowed = setScope(params("folder=f1&q=plan"), "folder");
    expect(narrowed.replace).toBe(true);
    expect(narrowed.next.get("in")).toBe("folder");
    expect(setScope(narrowed.next, "all").next.has("in")).toBe(false);
  });

  it("leaves search when a folder opens, as a new history entry", () => {
    const { next, replace } = openFolder(
      params("folder=f1&q=plan&in=folder&view=x"),
      "f2",
    );
    expect(replace).toBe(false);
    expect(next.toString()).toBe("folder=f2&view=x");
    expect(openFolder(params("folder=f1&q=x"), null).next.toString()).toBe("");
  });

  it("reads the 1-based page as an index, treating junk as page 1", () => {
    expect(readSearchParams(params("page=3")).pageIndex).toBe(2);
    for (const junk of ["page=1", "page=0", "page=-2", "page=2.5", "page=x"]) {
      expect(readSearchParams(params(junk)).pageIndex).toBe(0);
    }
  });

  it("pages in place, omitting page 1 and keeping other params", () => {
    const third = setPage(params("folder=f1&q=plan"), 2);
    expect(third.replace).toBe(true);
    expect(third.next.toString()).toBe("folder=f1&q=plan&page=3");
    expect(setPage(third.next, 0).next.toString()).toBe("folder=f1&q=plan");
  });

  it("starts a new folder, query or scope on page 1", () => {
    const paged = params("folder=f1&q=plan&page=3");
    expect(openFolder(paged, "f2").next.has("page")).toBe(false);
    expect(setQuery(paged, "plans").next.has("page")).toBe(false);
    expect(setScope(paged, "folder").next.has("page")).toBe(false);
  });
});
