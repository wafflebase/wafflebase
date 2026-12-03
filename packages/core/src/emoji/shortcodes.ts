/**
 * `:shortcode:` names and emoji in text (`docs/design/chat-reactions.md` §
 * Composer). Data-free like the rest of this module: the frontend feeds
 * `buildShortcodes` its lazily fetched `emojibase-data`, and the backend
 * feeds `emojiInText` the allowlist it already holds.
 */

import { emojiKey, MAX_EMOJI_CODE_POINTS, type EmojiIndex } from './index';

/** The fields of an `emojibase-data` `data.json` entry read here. */
export interface ShortcodeDataEntry {
  hexcode: string;
  emoji: string;
  skins?: { emoji: string; tone?: number | number[] }[];
}

/** One iamcal (Slack) name and the emoji it stands for. */
export interface Shortcode {
  name: string;
  emoji: string;
  /** The five single-tone variants, light to dark, where the emoji has them. */
  skins?: string[];
}

/**
 * Join `data.json` with `shortcodes/iamcal.json` (hexcode → name or
 * names): one row per name, aliases included, sorted by name.
 */
export function buildShortcodes(
  entries: readonly ShortcodeDataEntry[],
  names: Readonly<Record<string, string | string[]>>,
): Shortcode[] {
  const out: Shortcode[] = [];
  for (const entry of entries) {
    const raw = names[entry.hexcode];
    if (raw === undefined) continue;
    const tones: string[] = [];
    for (const skin of entry.skins ?? []) {
      if (typeof skin.tone === 'number') tones[skin.tone - 1] = skin.emoji;
    }
    const skins = tones.length === 5 ? tones : undefined;
    for (const name of Array.isArray(raw) ? raw : [raw]) {
      out.push(skins ? { name, emoji: entry.emoji, skins } : { name, emoji: entry.emoji });
    }
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * A `:` that starts a token — at the start, or after whitespace or `(` —
 * then the name typed so far. `10:30` and `https://` never match.
 */
const OPEN = /(?:^|[\s(]):([A-Za-z0-9_+-]*)$/;
const CLOSED = /(?:^|[\s(]):([A-Za-z0-9_+-]{2,}):$/;

/** Shortest name that opens the list. */
const MIN_QUERY = 2;

/**
 * The shortcode being typed at `caret`: the lowercased name and the index
 * of its `:`, or null when the caret is not in one (or it is too short).
 */
export function detectShortcodeQuery(
  text: string,
  caret: number,
): { query: string; start: number } | null {
  const before = text.slice(0, caret);
  const m = OPEN.exec(before);
  if (!m || m[1].length < MIN_QUERY) return null;
  return { query: m[1].toLowerCase(), start: caret - m[1].length - 1 };
}

/**
 * A shortcode closed by the `:` just before `caret` (`:tada:`): its
 * lowercased name and the index of its opening `:`.
 */
export function detectShortcodeClose(
  text: string,
  caret: number,
): { name: string; start: number } | null {
  const before = text.slice(0, caret);
  const m = CLOSED.exec(before);
  if (!m) return null;
  return { name: m[1].toLowerCase(), start: caret - m[1].length - 2 };
}

/**
 * Names containing `query`: an exact name first, then the ones it
 * prefixes, then the rest. Within each group, emoji in `preferred` (the
 * reader's recents, then the most used — best first) lead in that order,
 * a skin-toned recent counting for its base emoji; the others follow in
 * name order. So `:thu` offers 👍 before 👎.
 */
export function searchShortcodes(
  list: readonly Shortcode[],
  query: string,
  limit: number,
  preferred: readonly string[] = [],
): Shortcode[] {
  const q = query.toLowerCase();
  const exact: Shortcode[] = [];
  const prefix: Shortcode[] = [];
  const inner: Shortcode[] = [];
  for (const s of list) {
    if (s.name === q) exact.push(s);
    else if (s.name.startsWith(q)) prefix.push(s);
    else if (s.name.includes(q)) inner.push(s);
  }
  const rankOf = new Map<string, number>();
  preferred.forEach((emoji, i) => {
    const k = emojiKey(emoji);
    if (!rankOf.has(k)) rankOf.set(k, i);
  });
  const rank = (s: Shortcode) => {
    let best = Infinity;
    for (const e of [s.emoji, ...(s.skins ?? [])]) {
      best = Math.min(best, rankOf.get(emojiKey(e)) ?? Infinity);
    }
    return best;
  };
  // Stable, so names keep their order within one rank; two unranked names
  // compare as NaN, which `|| 0` makes a tie.
  const byRank = (group: Shortcode[]) => {
    if (rankOf.size === 0) return group;
    const ranks = new Map(group.map((s) => [s, rank(s)]));
    return group.sort((a, b) => ranks.get(a)! - ranks.get(b)! || 0);
  };
  return [...byRank(exact), ...byRank(prefix), ...byRank(inner)].slice(0, limit);
}

/** U+FE0E asks for text, U+FE0F for an emoji. */
const TEXT_STYLE = String.fromCharCode(0xfe0e);
const EMOJI_STYLE = String.fromCharCode(0xfe0f);

/** Drawn as an emoji by default, without asking for it with U+FE0F. */
const EMOJI_PRESENTATION = /\p{Emoji_Presentation}/u;

/**
 * The distinct emoji `text` holds, in order of first use, canonical, at
 * most `limit`. Longest match first, so a ZWJ or skin-tone sequence counts
 * once as itself. A text-default character (`©`, `™`, a bare `❤`) counts
 * only when written with U+FE0F, so plain prose records nothing.
 */
export function emojiInText(
  text: string,
  index: EmojiIndex,
  limit = Infinity,
): string[] {
  const points = [...text];
  const found: string[] = [];
  const seen = new Set<string>();
  let i = 0;
  while (i < points.length && found.length < limit) {
    let matched = 0;
    for (let n = Math.min(MAX_EMOJI_CODE_POINTS, points.length - i); n > 0; n--) {
      const piece = points.slice(i, i + n).join('');
      const canonical = index.get(emojiKey(piece));
      if (canonical === undefined) continue;
      matched = n;
      const drawn =
        !piece.includes(TEXT_STYLE) &&
        (n > 1 || piece.includes(EMOJI_STYLE) || EMOJI_PRESENTATION.test(piece));
      if (drawn && !seen.has(canonical)) {
        seen.add(canonical);
        found.push(canonical);
      }
      break;
    }
    i += matched || 1;
  }
  return found;
}
