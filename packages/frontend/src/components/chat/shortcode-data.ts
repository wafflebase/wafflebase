import { buildShortcodes, type Shortcode } from "@wafflebase/core/emoji";
import type { SkinTone } from "frimousse";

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
