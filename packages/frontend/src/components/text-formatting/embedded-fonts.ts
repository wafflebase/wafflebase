import type { DeckFont } from "@wafflebase/slides";

/**
 * Faces that come with a deck, registered in `document.fonts` while something
 * shows that deck.
 *
 * `document.fonts` is one global scope, but a family name is only unique
 * within a deck: two decks may embed different files as "Brand", and a deck
 * may embed its own "Inter". So a face is held, not just added: it stays while
 * at least one holder has it and is removed with the last. While two decks are
 * held at once (a revision preview over the editor), the later one wins for
 * both. Script-added faces also win over a stylesheet's face with the same
 * descriptors, which is what puts an embedded family above the web catalog.
 */
interface Entry {
  family: string;
  face: FontFace;
  holders: number;
  /** Settles when the face loaded or failed; never rejects. */
  ready: Promise<void>;
}

const entries = new Map<string, Entry>();

export interface FontHold {
  /** Settles when every face loaded or failed; never rejects. */
  ready: Promise<void>;
  release(): void;
}

const supported = () =>
  typeof document !== "undefined" && !!document.fonts && typeof FontFace !== "undefined";

/**
 * Register `fonts` until the returned hold is released. `resolve` turns a
 * stored `src` into a URL to fetch, or `null` to refuse it.
 */
export function holdEmbeddedFonts(
  fonts: readonly DeckFont[],
  resolve: (src: string) => string | null,
): FontHold {
  const held = new Map<string, Entry>();
  for (const font of supported() ? fonts : []) {
    const url = resolve(font.src);
    if (!url) continue;
    const key = JSON.stringify([font.family.toLowerCase(), url, font.weight, font.style]);
    if (held.has(key)) continue;
    let entry = entries.get(key);
    if (!entry) {
      const registered = register(font, url);
      if (!registered) continue;
      entry = registered;
      entries.set(key, entry);
    } else {
      // Re-adding moves the face last, so the newest holder's deck wins.
      if (entry.face.status !== "error" && document.fonts.delete(entry.face)) {
        document.fonts.add(entry.face);
      }
    }
    entry.holders++;
    held.set(key, entry);
  }
  let released = false;
  return {
    ready: Promise.all([...held.values()].map((e) => e.ready)).then(() => undefined),
    release() {
      if (released) return;
      released = true;
      for (const [key, entry] of held) {
        if (--entry.holders > 0) continue;
        document.fonts.delete(entry.face);
        entries.delete(key);
      }
    },
  };
}

/**
 * `undefined` when the browser refuses the descriptors. They come from the
 * shared document, so a collaborator can write a family no CSS parser takes;
 * that must cost the deck one font, not the whole editor.
 */
function register(font: DeckFont, url: string): Entry | undefined {
  let face: FontFace;
  try {
    face = new FontFace(font.family, `url(${JSON.stringify(url)})`, {
      ...(font.weight && { weight: font.weight }),
      ...(font.style && { style: font.style }),
    });
  } catch {
    return undefined;
  }
  // Added before it loads: only a face already in the set makes it fire
  // `loadingdone`, which is what repaints mounted editors.
  document.fonts.add(face);
  const ready = face.load().then(
    () => undefined,
    () => {
      document.fonts.delete(face);
    },
  );
  return { family: font.family.toLowerCase(), face, holders: 0, ready };
}

/**
 * When `family` is embedded in a held deck, a promise for its faces, so
 * callers load those instead of a web font of the same name. Else `null`.
 */
export function embeddedFontReady(family: string): Promise<void> | null {
  const name = family.toLowerCase();
  const own = [...entries.values()].filter(
    (e) => e.family === name && e.face.status !== "error",
  );
  if (own.length === 0) return null;
  return Promise.all(own.map((e) => e.ready)).then(() => undefined);
}
