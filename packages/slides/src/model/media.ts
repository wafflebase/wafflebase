/** How a video or a sound plays in the slideshow. */
export interface MediaPlayback {
  /** 0–1. Absent ⇒ 0.5, as PowerPoint has it. */
  volume?: number;
  muted?: true;
  loop?: true;
  /** How many times it plays, and for how long at most, all runs together. Absent ⇒ once. */
  repeat?: number;
  repeatMs?: number;
  /** Only seen (or its icon only shown) while it plays. */
  hideStopped?: true;
  /** A video fills the screen while it plays. */
  fullScreen?: true;
  /** How many slides it goes on over once it plays, 2–999. Absent ⇒ its own only. */
  slides?: number;
}

/**
 * The video or sound of a picture element (`ImageElement.data.media`). The
 * picture is its poster, which is what every surface but the slideshow shows,
 * and what older clients show there too.
 */
export interface SlideMedia extends MediaPlayback {
  kind: 'video' | 'audio';
  /** `/media/<uuid>.<ext>`: a file of the document. Nothing else is ever loaded. */
  src: string;
  /** Left out at the start and at the end. */
  trimStartMs?: number;
  trimEndMs?: number;
  fadeInMs?: number;
  fadeOutMs?: number;
}

/** What PowerPoint writes for "play across slides". */
export const MAX_MEDIA_SLIDES = 999;

/** What browsers play, by file extension. */
export const MEDIA_TYPES: ReadonlyMap<string, string> = new Map([
  ['mp4', 'video/mp4'],
  ['m4v', 'video/mp4'],
  ['mov', 'video/quicktime'],
  ['webm', 'video/webm'],
  ['mp3', 'audio/mpeg'],
  ['m4a', 'audio/mp4'],
  ['wav', 'audio/wav'],
  ['ogg', 'audio/ogg'],
]);

const STORED_SRC = /^\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.([a-z0-9]{1,5}))$/i;

/** The file a stored `src` names, or `undefined` for anything that must not be loaded. */
export function mediaFileId(src: unknown): string | undefined {
  const m = typeof src === 'string' ? STORED_SRC.exec(src) : null;
  return m && MEDIA_TYPES.has(m[2].toLowerCase()) ? m[1] : undefined;
}

/** The stored medium, checked: peers and `PUT .../content` may write anything. */
export function readMedia(
  raw: unknown,
  accepts: (src: string) => boolean = (src) => mediaFileId(src) !== undefined,
): SlideMedia | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const m = raw as Record<string, unknown>;
  if ((m.kind !== 'video' && m.kind !== 'audio') || typeof m.src !== 'string' || !accepts(m.src)) return undefined;
  const ms = (name: string) => {
    const v = m[name];
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? { [name]: v } : {};
  };
  const on = (name: string) => (m[name] === true ? { [name]: true } : {});
  const { volume, slides, repeat } = m;
  return {
    kind: m.kind,
    src: m.src,
    ...(Number.isInteger(slides) && (slides as number) >= 2 && { slides: Math.min(slides as number, MAX_MEDIA_SLIDES) }),
    ...(typeof repeat === 'number' && Number.isFinite(repeat) && repeat > 0 && { repeat }),
    ...(typeof volume === 'number' && volume >= 0 && volume <= 1 && { volume }),
    ...Object.assign({}, ...['muted', 'loop', 'hideStopped', 'fullScreen'].map(on)),
    ...Object.assign({}, ...['trimStartMs', 'trimEndMs', 'fadeInMs', 'fadeOutMs', 'repeatMs'].map(ms)),
  };
}

/**
 * A sound that plays with a transition, an animation or a link, or an end to
 * those that play. It is stored as one string: `stop`, or the `src` of a file
 * and after a `#` the name the file it came from gave it.
 */
export type SoundEffect = 'stop' | { src: string; name?: string };

const MAX_SOUND_NAME = 200;

export function soundText(sound: SoundEffect): string {
  if (sound === 'stop') return sound;
  const name = sound.name?.slice(0, MAX_SOUND_NAME);
  return name ? `${sound.src}#${encodeURIComponent(name)}` : sound.src;
}

/** The stored sound, checked: only an audio file of the document is ever loaded. */
export function readSound(raw: unknown): SoundEffect | undefined {
  if (typeof raw !== 'string' || raw.length > 4 * MAX_SOUND_NAME * 9) return undefined;
  if (raw === 'stop') return raw;
  const cut = raw.indexOf('#');
  const src = cut < 0 ? raw : raw.slice(0, cut);
  const id = mediaFileId(src);
  if (!id || !MEDIA_TYPES.get(id.slice(id.lastIndexOf('.') + 1).toLowerCase())!.startsWith('audio/')) return undefined;
  try {
    const name = cut < 0 ? '' : decodeURIComponent(raw.slice(cut + 1));
    return { src, ...(name && { name }) };
  } catch {
    return { src };
  }
}
