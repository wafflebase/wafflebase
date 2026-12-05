/**
 * `snippet` split around each case-insensitive occurrence of `query`: the
 * odd-indexed parts are the matches. A snippet that matched only inside
 * markup (a mention's user id) has none.
 */
export function splitMatches(snippet: string, query: string): string[] {
  const q = query.trim();
  if (!q) return [snippet];
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return snippet.split(new RegExp(`(${escaped})`, "gi"));
}
