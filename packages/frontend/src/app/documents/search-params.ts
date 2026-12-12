import type { SearchScope } from "./use-document-search";

/**
 * The documents page's URL state (docs/design/document-search.md): the
 * open folder (`folder`), the search query (`q`), its scope (`in`) and the
 * list page (`page`, 1-based, absent on page 1). Search and the page live
 * in the URL so opening a result and coming Back, or reloading, lands on
 * the same rows. Each edit returns new params and whether to replace the
 * history entry rather than push one; other params are kept, so an
 * unrelated future one on the route survives.
 */
export interface ParamsEdit {
  next: URLSearchParams;
  /** A keystroke or a scope toggle is not a step Back should walk. */
  replace: boolean;
}

export function readSearchParams(params: URLSearchParams): {
  folderId: string | null;
  query: string;
  scope: SearchScope;
  /** 0-based, like TanStack's; a missing or malformed `page` is page 1. */
  pageIndex: number;
} {
  const page = Number(params.get("page"));
  return {
    folderId: params.get("folder"),
    query: params.get("q") ?? "",
    scope: params.get("in") === "folder" ? "folder" : "all",
    pageIndex: Number.isSafeInteger(page) && page > 1 ? page - 1 : 0,
  };
}

/** Open a folder (null = root). Opening a folder leaves search. */
export function openFolder(
  params: URLSearchParams,
  folderId: string | null,
): ParamsEdit {
  const next = new URLSearchParams(params);
  if (folderId) next.set("folder", folderId);
  else next.delete("folder");
  next.delete("q");
  next.delete("in");
  next.delete("page");
  return { next, replace: false };
}

/**
 * Set the query; clearing it also drops the scope. A new query (or scope,
 * below) is a new set of rows, so it starts again on page 1.
 */
export function setQuery(params: URLSearchParams, query: string): ParamsEdit {
  const next = new URLSearchParams(params);
  next.delete("page");
  if (query) next.set("q", query);
  else {
    next.delete("q");
    next.delete("in");
  }
  return { next, replace: true };
}

/** Search everywhere (the default, so no param) or in the open folder. */
export function setScope(
  params: URLSearchParams,
  scope: SearchScope,
): ParamsEdit {
  const next = new URLSearchParams(params);
  next.delete("page");
  if (scope === "folder") next.set("in", "folder");
  else next.delete("in");
  return { next, replace: true };
}

/**
 * Move to a page of the list (0-based). Replaced, not pushed: paging stays
 * in the same folder or results, like a scope toggle, so Back leaves the
 * list instead of walking its pages. Opening a document still pushes over
 * this entry, which is what brings Back to the same page.
 */
export function setPage(
  params: URLSearchParams,
  pageIndex: number,
): ParamsEdit {
  const next = new URLSearchParams(params);
  if (pageIndex > 0) next.set("page", String(pageIndex + 1));
  else next.delete("page");
  return { next, replace: true };
}
