import { buildShortcodes, type Shortcode } from "@wafflebase/core/emoji";
import type { SkinTone } from "frimousse";
import type { CustomEmojiDto } from "@/api/chat-emoji";

/*
 * The `:shortcode:` names (docs/design/chat-reactions.md § Composer, R3):
 * iamcal (Slack) names joined to the picker's own `data.json`. Both are
 * self-hosted JSON (`emojibaseAssets` in vite.config.ts), fetched the first
 * time someone types a shortcode, never bundled: `data.json` is the same
 * URL the picker reads, so the browser fetches it once for both.
 */

const BASE = `/emoji/${__EMOJIBASE_VERSION__}/en`;

let loaded: Shortcode[] | null = null;
let loading: Promise<Shortcode[]> | null = null;

/** The names, if they have arrived. */
export function peekShortcodes(): Shortcode[] | null {
  return loaded;
}

/** Fetch and join the names once; a failure is retried on the next call. */
export function loadShortcodes(): Promise<Shortcode[]> {
  if (loaded) return Promise.resolve(loaded);
  if (!loading) {
    const get = (path: string) =>
      fetch(`${BASE}/${path}`).then((res) => {
        if (!res.ok) throw new Error(`${path}: ${res.status}`);
        return res.json();
      });
    loading = Promise.all([get("data.json"), get("shortcodes/iamcal.json")])
      .then(([data, names]) => (loaded = buildShortcodes(data, names)))
      .catch((err: unknown) => {
        loading = null;
        throw err;
      });
  }
  return loading;
}

const TONES: readonly SkinTone[] = [
  "light",
  "medium-light",
  "medium",
  "medium-dark",
  "dark",
];

/** The emoji a name inserts, in the picker's default skin tone. */
export function shortcodeEmoji(s: Shortcode, tone: SkinTone): string {
  const i = TONES.indexOf(tone);
  return (i >= 0 && s.skins?.[i]) || s.emoji;
}

/**
 * One `:` suggestion: an iamcal name, which inserts its Unicode emoji, or a
 * workspace's custom emoji (docs/design/chat-custom-emoji.md § Frontend),
 * which inserts `:name:` for the renderer to draw.
 */
export type ShortcodeItem =
  | { kind: "standard"; name: string; shortcode: Shortcode }
  | { kind: "custom"; name: string; emoji: CustomEmojiDto };

/**
 * Merge iamcal matches (`searchShortcodes`' order: exact, prefix, the rest)
 * with the custom emoji whose names contain `query`, group by group, custom
 * first within a group (in name order), cut to `limit`. A custom name never
 * equals an iamcal one: the server refuses those.
 */
export function mergeShortcodeItems(
  standard: readonly Shortcode[],
  custom: readonly CustomEmojiDto[],
  query: string,
  limit: number,
): ShortcodeItem[] {
  const q = query.toLowerCase();
  const group = (name: string) =>
    name === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2 : -1;
  const groups: ShortcodeItem[][] = [[], [], []];
  const sorted = [...custom].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  for (const emoji of sorted) {
    const g = group(emoji.name);
    if (g >= 0) groups[g].push({ kind: "custom", name: emoji.name, emoji });
  }
  for (const shortcode of standard) {
    const g = group(shortcode.name);
    if (g >= 0) {
      groups[g].push({ kind: "standard", name: shortcode.name, shortcode });
    }
  }
  return groups.flat().slice(0, limit);
}
