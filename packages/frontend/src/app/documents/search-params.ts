import type { SearchScope } from "./use-document-search";

/**
 * The documents page's URL state (docs/design/document-search.md): the
 * open folder (`folder`), the search query (`q`) and its scope (`in`).
 * Search lives in the URL so opening a result and coming Back lands on the
 * same results. Each edit returns new params and whether to replace the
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
} {
  return {
    folderId: params.get("folder"),
    query: params.get("q") ?? "",
    scope: params.get("in") === "folder" ? "folder" : "all",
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
  return { next, replace: false };
}

/** Set the query; clearing it also drops the scope. */
export function setQuery(params: URLSearchParams, query: string): ParamsEdit {
  const next = new URLSearchParams(params);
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
  if (scope === "folder") next.set("in", "folder");
  else next.delete("in");
  return { next, replace: true };
}
