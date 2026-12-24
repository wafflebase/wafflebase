/**
 * Faces that come with a deck or board, registered in `document.fonts` while
 * something shows it.
 *
 * `document.fonts` is one global scope, so a face is registered under a
 * private name (`deckFontAliases`), never the family the document stores: a
 * deck's "Inter" must not redraw the app's menus or the next document. A face
 * is held, not just added: it stays while at least one holder has it.
 */
export interface EmbeddedFace {
  /** The private name the text is drawn with. */
  name: string;
  url: string;
  weight?: string;
  style?: "italic";
}

interface Entry {
  face: FontFace;
  connected: boolean;
  holders: number;
}

const entries = new Map<string, Entry>();

export interface FontHold {
  /**
   * Make the held faces, or only those with one of `names`, available to
   * text. The browser downloads a face once text needs it.
   */
  connect(names?: ReadonlySet<string>): void;
  release(): void;
}

const supported = () =>
  typeof document !== "undefined" && !!document.fonts && typeof FontFace !== "undefined";

/** Keep `faces` until the returned hold is released. */
export function holdEmbeddedFonts(faces: readonly EmbeddedFace[]): FontHold {
  const held = new Map<string, { name: string; entry: Entry }>();
  for (const { name, url, weight, style } of supported() ? faces : []) {
    const key = JSON.stringify([name, url, weight, style]);
    if (held.has(key)) continue;
    let entry = entries.get(key);
    if (!entry) {
      entry = createEntry({ name, url, weight, style });
      if (!entry) continue;
      entries.set(key, entry);
    }
    entry.holders++;
    held.set(key, { name, entry });
  }
  let released = false;
  return {
    connect(names) {
      if (released) return;
      for (const { name, entry } of held.values()) {
        if (entry.connected || (names && !names.has(name))) continue;
        entry.connected = true;
        if (entry.face.status !== "error") document.fonts.add(entry.face);
      }
    },
    release() {
      if (released) return;
      released = true;
      for (const [key, { entry }] of held) {
        if (--entry.holders > 0) continue;
        document.fonts.delete(entry.face);
        entries.delete(key);
      }
    },
  };
}

/**
 * `undefined` when the browser refuses the descriptors. They come from the
 * shared document, so that must cost the deck one font, not the whole editor.
 */
function createEntry({ name, url, weight, style }: EmbeddedFace): Entry | undefined {
  let face: FontFace;
  try {
    face = new FontFace(name, `url(${JSON.stringify(url)})`, {
      ...(weight && { weight }),
      ...(style && { style }),
    });
  } catch {
    return undefined;
  }
  const entry: Entry = { face, connected: false, holders: 0 };
  face.loaded.then(
    () => {
      // The browser fires `loadingdone` only once nothing is loading any
      // more, so a slow font would keep the one on screen from being drawn.
      // Every surface repaints on this event: announce each face by itself.
      if (entry.holders > 0) document.fonts.dispatchEvent(new Event("loadingdone"));
    },
    () => {
      document.fonts.delete(face);
    },
  );
  return entry;
}
