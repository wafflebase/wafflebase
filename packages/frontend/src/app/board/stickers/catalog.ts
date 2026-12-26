/** The sticker tray's groups, in tray order. */
export const STICKER_CATEGORIES = [
  "animals",
  "food",
  "nature",
  "hearts",
  "marks",
  "fun",
  "school",
] as const;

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
  { id: "sleepy-fox", category: "animals", name: "Sleepy fox", w: 512, h: 508 },
  { id: "sea-turtle", category: "animals", name: "Sea turtle", w: 512, h: 472 },
  { id: "dolphin", category: "animals", name: "Dolphin", w: 512, h: 397 },
  { id: "butterfly", category: "animals", name: "Butterfly", w: 512, h: 425 },
  { id: "red-octopus", category: "animals", name: "Red octopus", w: 512, h: 468 },
  { id: "winter-robin", category: "animals", name: "Robin", w: 512, h: 402 },
  { id: "snail", category: "animals", name: "Snail", w: 512, h: 349 },
  { id: "striped-fish", category: "animals", name: "Striped fish", w: 512, h: 410 },
  { id: "baby-squid", category: "animals", name: "Baby squid", w: 421, h: 512 },
  { id: "pink-jellyfish", category: "animals", name: "Pink jellyfish", w: 416, h: 512 },
  { id: "strawberry", category: "food", name: "Strawberry", w: 421, h: 512 },
  { id: "glazed-donut", category: "food", name: "Glazed donut", w: 512, h: 490 },
  { id: "soft-serve-cone", category: "food", name: "Soft-serve cone", w: 325, h: 512 },
  { id: "pastry", category: "food", name: "Cake slice", w: 455, h: 512 },
  { id: "hot-cocoa", category: "food", name: "Hot cocoa", w: 498, h: 512 },
  { id: "pizza", category: "food", name: "Pizza", w: 512, h: 477 },
  { id: "burger", category: "food", name: "Burger", w: 512, h: 501 },
  { id: "onigiri", category: "food", name: "Rice ball", w: 496, h: 512 },
  { id: "ramen-bowl", category: "food", name: "Ramen bowl", w: 512, h: 462 },
  { id: "flower-yellow", category: "nature", name: "Yellow flower", w: 473, h: 512 },
  { id: "flower-red", category: "nature", name: "Red flower", w: 512, h: 486 },
  { id: "sun-burst", category: "nature", name: "Sun", w: 512, h: 477 },
  { id: "puffy-cloud", category: "nature", name: "Cloud", w: 512, h: 364 },
  { id: "crescent-moon", category: "nature", name: "Crescent moon", w: 465, h: 512 },
  { id: "mushroom", category: "nature", name: "Mushroom", w: 512, h: 503 },
  { id: "potted-cactus", category: "nature", name: "Potted cactus", w: 416, h: 512 },
  { id: "monstera-leaf", category: "nature", name: "Monstera leaf", w: 475, h: 512 },
  { id: "snowman", category: "nature", name: "Snowman", w: 480, h: 512 },
  { id: "snowflake", category: "nature", name: "Snowflake", w: 439, h: 512 },
  { id: "heart-burst", category: "hearts", name: "Beaming heart", w: 512, h: 328 },
  { id: "double-hearts", category: "hearts", name: "Double hearts", w: 512, h: 301 },
  { id: "triple-heart-swirl", category: "hearts", name: "Heart vine", w: 512, h: 259 },
  { id: "star-outline", category: "hearts", name: "Red star", w: 512, h: 497 },
  { id: "solid-star", category: "hearts", name: "Green star", w: 512, h: 451 },
  { id: "sparkle-four", category: "hearts", name: "Pink sparkle", w: 448, h: 512 },
  { id: "lightning-bolt", category: "hearts", name: "Lightning bolt", w: 329, h: 512 },
  { id: "crown", category: "hearts", name: "Crown", w: 512, h: 388 },
  { id: "curly-arrow", category: "marks", name: "Curly arrow", w: 512, h: 251 },
  { id: "loop-arrow-orange", category: "marks", name: "Loop arrow", w: 512, h: 462 },
  { id: "down-arrow", category: "marks", name: "Down arrow", w: 223, h: 512 },
  { id: "checkmark", category: "marks", name: "Check mark", w: 512, h: 439 },
  { id: "hand-drawn-x", category: "marks", name: "X mark", w: 492, h: 512 },
  { id: "question-mark", category: "marks", name: "Question mark", w: 348, h: 512 },
  { id: "exclamation-mark", category: "marks", name: "Exclamation mark", w: 342, h: 512 },
  { id: "speech-bubble", category: "marks", name: "Speech bubble", w: 512, h: 473 },
  { id: "party-popper", category: "fun", name: "Party popper", w: 512, h: 498 },
  { id: "trophy", category: "fun", name: "Trophy", w: 512, h: 486 },
  { id: "rocket", category: "fun", name: "Rocket", w: 510, h: 512 },
  { id: "headphones", category: "fun", name: "Headphones", w: 512, h: 482 },
  { id: "electric-guitar", category: "fun", name: "Electric guitar", w: 492, h: 512 },
  { id: "music-notes", category: "fun", name: "Music note", w: 504, h: 512 },
  { id: "vinyl-record", category: "fun", name: "Vinyl record", w: 512, h: 492 },
  { id: "cassette", category: "fun", name: "Cassette tape", w: 512, h: 417 },
  { id: "yellow-pencil", category: "school", name: "Yellow pencil", w: 435, h: 512 },
  { id: "book-stack", category: "school", name: "Stack of books", w: 508, h: 512 },
  { id: "open-book", category: "school", name: "Open book", w: 512, h: 413 },
  { id: "school-backpack", category: "school", name: "Backpack", w: 439, h: 512 },
  { id: "craft-scissors", category: "school", name: "Scissors", w: 499, h: 512 },
  { id: "torn-masking-tape", category: "school", name: "Masking tape", w: 512, h: 305 },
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
