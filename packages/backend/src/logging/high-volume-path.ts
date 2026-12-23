/**
 * Routes too busy to log at info: image and font upload / fetch, document
 * preview upload / fetch, and cell-level CRUD. Only the path counts. The query
 * string is the caller's to choose, and matching it would let anyone append
 * `?x=/fonts` to a mutation and drop it from the audit trail.
 */
export function isHighVolumePath(url: string | undefined): boolean {
  const path = (url ?? '').split(/[?#]/, 1)[0];
  return /\/(?:(?:images|fonts|cells)(?:\/|$)|thumbnail$)/.test(path);
}
