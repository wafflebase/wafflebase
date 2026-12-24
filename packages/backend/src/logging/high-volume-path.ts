/**
 * Routes too busy to log at info: image and font upload / fetch, document
 * preview upload / fetch, and cell-level CRUD. Only the path counts. The query
 * string is the caller's to choose, and matching it would let anyone append
 * `?x=/fonts` to a mutation and drop it from the audit trail. The same goes
 * for the segment after `/workspaces/`, which may be a slug.
 */
export function isHighVolumePath(url: string | undefined): boolean {
  const path = (url ?? '').split(/[?#]/, 1)[0];
  return /(?<!\/workspaces)\/(?:(?:images|fonts|cells)(?:\/|$)|thumbnail$)/.test(path);
}
