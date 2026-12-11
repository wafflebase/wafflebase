/**
 * Emoji identity for chat reactions (`docs/design/chat-reactions.md` §
 * Normalization). Data-free: each side feeds `buildEmojiIndex` its own copy
 * of `emojibase-data` (pinned to one exact version in the backend and the
 * frontend), so this package stays dependency-free.
 *
 * The canonical form of an emoji is the fully-qualified sequence as
 * `emojibase-data` writes it. Two spellings are the same emoji when they
 * differ only in variation selectors (U+FE0E, U+FE0F) — the key below — and
 * over the whole dataset that key never collides, so it identifies a
 * sequence.
 */

/** The fields of an `emojibase-data` compact entry this module reads. */
export interface EmojiEntry {
  unicode: string;
  /** Absent for regional indicators; 2 is the component group. */
  group?: number;
  skins?: EmojiEntry[];
}

/** Lookup key → canonical sequence. */
export type EmojiIndex = ReadonlyMap<string, string>;

/** The most code points a canonical sequence (and so a code) may carry. */
export const MAX_EMOJI_CODE_POINTS = 10;

/** `emojibase`'s component group: skin-tone swatches, hair components. */
const COMPONENT_GROUP = 2;

const VARIATION_SELECTORS = /[︎️]/g;

/** The lookup key of a sequence: every variation selector removed. */
export function emojiKey(s: string): string {
  return s.replace(VARIATION_SELECTORS, '');
}

/**
 * Index a dataset by key. Entries without a group (lone regional
 * indicators) and the component group are left out, so neither can be a
 * reaction; every skin variant is its own entry.
 */
export function buildEmojiIndex(
  entries: readonly EmojiEntry[],
): Map<string, string> {
  const index = new Map<string, string>();
  const add = (e: EmojiEntry) => {
    if (e.group === undefined || e.group === COMPONENT_GROUP) return;
    index.set(emojiKey(e.unicode), e.unicode);
  };
  for (const entry of entries) {
    add(entry);
    for (const skin of entry.skins ?? []) {
      add({ ...skin, group: skin.group ?? entry.group });
    }
  }
  return index;
}

/** The canonical sequence for `input`, or null when it is not an emoji. */
export function normalizeEmoji(
  input: string,
  index: EmojiIndex,
): string | null {
  if (input.length === 0) return null;
  return index.get(emojiKey(input)) ?? null;
}

/**
 * How an emoji travels in a URL: lowercase hex code points joined by `-`
 * (`2764-fe0f`, `1f44d-1f3fd`). ASCII keeps paths readable in access logs.
 */
export function emojiCode(emoji: string): string {
  if (isCustomEmojiKey(emoji)) return emoji;
  return [...emoji].map((c) => c.codePointAt(0)!.toString(16)).join('-');
}

/** A well-formed code: 1–10 lowercase hex code points of 1–6 digits. */
export const EMOJI_CODE_PATTERN = new RegExp(
  `^[0-9a-f]{1,6}(?:-[0-9a-f]{1,6}){0,${MAX_EMOJI_CODE_POINTS - 1}}$`,
);

/**
 * The string a code spells, or null when the code is malformed or names a
 * code point that is not a scalar value (past U+10FFFF, or a surrogate). It
 * does not say the result is an emoji: `normalizeEmoji` does.
 */
export function emojiFromCode(code: string): string | null {
  if (isCustomEmojiKey(code)) return code;
  if (!EMOJI_CODE_PATTERN.test(code)) return null;
  const points = code.split('-').map((h) => parseInt(h, 16));
  if (points.some((p) => p > 0x10ffff || (p >= 0xd800 && p <= 0xdfff))) {
    return null;
  }
  return String.fromCodePoint(...points);
}

/*
 * Workspace custom emoji (docs/design/chat-custom-emoji.md). A reaction or a
 * recent names one as `custom:<uuid>`; a message body names it `:name:`.
 * The key carries no hex ambiguity, so it travels in a URL unchanged.
 */

export const CUSTOM_EMOJI_PREFIX = 'custom:';

const CUSTOM_EMOJI_KEY = /^custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A custom emoji's name, without colons: what `:name:` spells. */
export const CUSTOM_EMOJI_NAME = /^[a-z0-9_-]{2,32}$/;

/** True when `s` is a well-formed custom emoji key (`custom:<uuid>`). */
export function isCustomEmojiKey(s: string): boolean {
  return CUSTOM_EMOJI_KEY.test(s);
}

/** The reaction key for a custom emoji id. */
export function customEmojiKey(id: string): string {
  return CUSTOM_EMOJI_PREFIX + id;
}

/** The custom emoji id a key names, or null when it is not a custom key. */
export function customEmojiId(key: string): string | null {
  return isCustomEmojiKey(key) ? key.slice(CUSTOM_EMOJI_PREFIX.length) : null;
}

export * from './shortcodes';
