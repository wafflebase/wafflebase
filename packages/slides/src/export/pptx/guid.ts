const GUID = /^\{[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}\}$/i;

/** FNV-1a over UTF-16 code units, from `seed`. */
function hash32(text: string, seed: number): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  // Spread the last characters over the whole word.
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  return (h ^ (h >>> 13)) >>> 0;
}

/**
 * `id` when it is a `{GUID}`, as an imported one is, else a GUID that is always
 * the same for the same `id`, so that two exports of a deck agree.
 */
export function guidFor(id: string): string {
  if (GUID.test(id)) return id.toUpperCase();
  const hex = [1, 2, 3, 4].map((n) => hash32(id, n).toString(16).padStart(8, '0')).join('').toUpperCase();
  // Version 4, variant 1: the form of a random one.
  return `{${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}}`;
}
