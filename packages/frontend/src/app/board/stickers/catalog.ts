/** The sticker tray's groups, in tray order. */
export const STICKER_CATEGORIES = ["animals"] as const;

export type StickerCategory = (typeof STICKER_CATEGORIES)[number];

/** One sticker: a file in `public/stickers/trazo/<id>.svg`. */
export interface BoardSticker {
  /** File name without `.svg`. Stored in boards for good: never rename. */
  id: string;
  category: StickerCategory;
  /** English name, stored as the image's `alt`. */
  name: string;
  /** Intrinsic size; only the aspect ratio matters. */
  w: number;
  h: number;
}

export const BOARD_STICKERS: readonly BoardSticker[] = [
  { id: "dolphin", category: "animals", name: "Dolphin", w: 256, h: 256 },
  { id: "red-octopus", category: "animals", name: "Red octopus", w: 256, h: 256 },
];

/** The sticker's path on the app's own origin, for the app's own UI. */
export function stickerPath(id: string): string {
  return `/stickers/trazo/${id}.svg`;
}

/**
 * The URL stored in the document. Absolute, because the export image fetcher
 * prefixes a relative path with the API origin, where the file is not.
 */
export function stickerSrc(id: string, origin: string = window.location.origin): string {
  return new URL(stickerPath(id), origin).href;
}
