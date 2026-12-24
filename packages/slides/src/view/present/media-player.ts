import type { MediaCommand } from '../../anim/behaviors';
import { flattenElements } from '../../model/group';
import { readMedia, readSound, type SlideMedia } from '../../model/media';
import type { Slide } from '../../model/presentation';
import type { LivePicture } from '../canvas/image-renderer';

/** PowerPoint's own when a file says nothing. */
const DEFAULT_VOLUME = 0.5;

interface Player {
  media: SlideMedia;
  /** Absent until it is first asked to play: nothing is loaded for a slide passed by. */
  node?: HTMLVideoElement | HTMLAudioElement;
  /** While its address is asked for: where to start then, unless it was stopped meanwhile. */
  waiting?: { atMs?: number } | null;
  /** Times it has been played to its end since it was started. */
  runs?: number;
  /** It has played as often and as long as it should. */
  over?: boolean;
}

export interface MediaPlayerOptions {
  /** Where the file behind a stored `src` is; asked only for the document's own files. */
  url: (src: string) => string | Promise<string>;
  /** What is seen has changed: something started, stopped or has a first frame. */
  onChange: () => void;
}

/** Plays the videos and sounds of one slide at a time. */
/** What the media of `slide` show before anything plays. */
export function picturesOnEntry(slide: Slide): Map<string, LivePicture> {
  return new Map(flattenElements(slide.elements).flatMap((el): [string, LivePicture][] =>
    el.type === 'image' && readMedia(el.data.media)?.hideStopped ? [[el.id, 'hidden']] : []));
}

export class MediaPlayer {
  private readonly options: MediaPlayerOptions;
  private players = new Map<string, Player>();
  /** What goes on from earlier slides, and over how many more it does. */
  private carried = new Map<Player, number>();
  /** The last sound effect: they play one at a time, and go on when the slide changes. */
  private sound: Player | undefined;

  constructor(options: MediaPlayerOptions) {
    this.options = options;
  }

  /** Go to `slide`. What it still has, unchanged, goes on playing. */
  enter(slide: Slide): void {
    const found = new Map<string, SlideMedia>();
    for (const el of flattenElements(slide.elements)) {
      const media = el.type === 'image' ? readMedia(el.data.media) : undefined;
      if (media) found.set(el.id, media);
    }
    for (const [id, player] of this.players) {
      if (JSON.stringify(found.get(id)) !== JSON.stringify(player.media)) this.drop(id);
    }
    for (const [id, media] of found) if (!this.players.has(id)) this.players.set(id, { media });
    // Back where it is from, it starts anew.
    for (const player of [...this.carried.keys()]) {
      if ([...found.values()].some((m) => m.src === player.media.src)) this.release(player);
    }
  }

  /** Leave the slide for another. What goes on over several slides does. */
  leave(): void {
    for (const [player, slides] of [...this.carried]) {
      if (slides > 1) this.carried.set(player, slides - 1);
      else this.release(player);
    }
    for (const [id, player] of this.players) {
      const slides = (player.media.slides ?? 1) - 1;
      if (slides > 0 && (this.isPlaying(id) || player.waiting)) this.carried.set(player, slides);
      else this.release(player);
    }
    this.players.clear();
  }

  /** The show is over. */
  stop(): void {
    this.leave();
    for (const player of [...this.carried.keys()]) this.release(player);
    if (this.sound) this.release(this.sound);
    this.sound = undefined;
  }

  /**
   * Play the sound effect stored as `sound`, or end the sounds that play. One
   * takes the place of the one before it.
   */
  playSound(sound: unknown, { volume = 1, loop = false } = {}): void {
    const effect = readSound(sound);
    if (!effect) return;
    if (this.sound) this.release(this.sound);
    this.sound = undefined;
    if (effect === 'stop') {
      for (const player of [...this.players.values(), ...this.carried.keys()]) {
        if (player.media.kind === 'audio') this.halt(player);
      }
      return;
    }
    const media = readMedia({ kind: 'audio', src: effect.src, volume, loop });
    if (!media) return;
    this.sound = { media };
    this.play(this.sound, 0);
  }

  private halt(player: Player): void {
    if (player.waiting) player.waiting = null;
    player.node?.pause();
    if (player.node) player.node.currentTime = this.start(player);
  }

  private drop(id: string): void {
    const player = this.players.get(id);
    this.players.delete(id);
    if (player) this.release(player);
  }

  private release(player: Player): void {
    const { node } = player;
    this.carried.delete(player);
    if (!node) return;
    player.node = undefined;
    node.pause();
    // Stops the download as well.
    node.removeAttribute('src');
    node.load();
  }

  get ids(): string[] {
    return [...this.players.keys()];
  }

  isPlaying(id: string): boolean {
    const node = this.players.get(id)?.node;
    return !!node && !node.paused && !node.ended;
  }

  /** Whether the picture changes by itself. */
  get isMoving(): boolean {
    return this.ids.some((id) => this.players.get(id)!.media.kind === 'video' && this.isPlaying(id));
  }

  command(id: string, command: MediaCommand, atMs = 0): void {
    const player = this.players.get(id);
    if (!player) return;
    switch (command) {
      case 'play':
        return this.play(player, atMs);
      case 'resume':
        return this.play(player);
      case 'toggle':
        return this.isPlaying(id) ? this.players.get(id)!.node!.pause() : this.play(player);
      case 'pause':
        if (player.waiting) player.waiting = null;
        player.node?.pause();
        return;
      case 'stop':
        return this.halt(player);
    }
  }

  private start({ media }: Player): number {
    return (media.trimStartMs ?? 0) / 1000;
  }

  /** In seconds; endless while the length is not known. */
  private end({ media, node }: Player): number {
    const length = node && Number.isFinite(node.duration) ? node.duration : Infinity;
    return Math.max(this.start({ media }), length - (media.trimEndMs ?? 0) / 1000);
  }

  /** From `atMs` after its start, or from where it was. */
  private play(player: Player, atMs?: number): void {
    const node = (player.node ??= this.load(player));
    if (player.waiting !== undefined) {
      player.waiting = { atMs };
      return;
    }
    const at = node.currentTime;
    const anew = atMs !== undefined || player.over || node.ended || at < this.start(player) || at >= this.end(player);
    if (anew) {
      node.currentTime = this.start(player) + (atMs ?? 0) / 1000;
      player.runs = 0;
      player.over = false;
    }
    this.adjust(player);
    // Refused without a click before it; the poster stays.
    void Promise.resolve(node.play()).catch(() => this.options.onChange());
  }

  private load(player: Player): HTMLVideoElement | HTMLAudioElement {
    const { media } = player;
    const node = document.createElement(media.kind);
    node.preload = 'auto';
    node.muted = !!media.muted;
    if (media.kind === 'video') (node as HTMLVideoElement).playsInline = true;
    for (const type of ['play', 'pause', 'loadeddata', 'seeked', 'error']) node.addEventListener(type, this.options.onChange);
    node.addEventListener('timeupdate', () => this.adjust(player));
    node.addEventListener('ended', () => {
      if (player.node === node) this.runEnded(player);
    });
    const url = this.options.url(media.src);
    // The picture may be read back from the canvas, and the file needs the session.
    node.crossOrigin = 'use-credentials';
    if (typeof url === 'string') {
      node.src = url;
      return node;
    }
    player.waiting = {};
    url.then(
      (address) => {
        const { waiting } = player;
        player.waiting = undefined;
        if (player.node !== node) return;
        node.src = address;
        if (waiting) this.play(player, waiting.atMs);
      },
      () => {
        // The next click asks again.
        player.waiting = undefined;
        if (player.node === node) player.node = undefined;
      },
    );
    return node;
  }

  /** One time through, in ms. */
  private runMs(player: Player): number {
    return (this.end(player) - this.start(player)) * 1000;
  }

  /** All the time it plays for, in ms. */
  private totalMs(player: Player): number {
    const { loop, repeat, repeatMs } = player.media;
    const runs = loop ? Infinity : (repeat ?? (repeatMs === undefined ? 1 : Infinity));
    return Math.min(runs * this.runMs(player), repeatMs ?? Infinity);
  }

  /** Start over, unless that was the last time. */
  private runEnded(player: Player): void {
    const node = player.node!;
    player.runs = (player.runs ?? 0) + 1;
    const { loop, repeat = 1 } = player.media;
    const run = this.runMs(player);
    // Not every file tells how long it is.
    const last = Number.isFinite(run) ? run <= 0 || player.runs * run >= this.totalMs(player) - 1 : !loop && player.runs >= repeat;
    if (last) return this.finish(player);
    node.currentTime = this.start(player);
    if (node.paused || node.ended) void Promise.resolve(node.play()).catch(() => this.options.onChange());
  }

  private finish(player: Player): void {
    player.over = true;
    player.node!.pause();
    this.options.onChange();
  }

  /** Volume for where it is, and an end before the file's own. */
  private adjust(player: Player): void {
    const { media, node } = player;
    if (!node) return;
    const [start, end] = [this.start(player), this.end(player)];
    const [since, left] = [(node.currentTime - start) * 1000, (end - node.currentTime) * 1000];
    const fade = (ms: number, over: number | undefined): number => (over ? Math.max(0, Math.min(1, ms / over)) : 1);
    node.volume = (media.volume ?? DEFAULT_VOLUME) * fade(since, media.fadeInMs) * fade(left, media.fadeOutMs);
    if (node.paused) return;
    // The file's own end is told by `ended`.
    if (left <= 0 && media.trimEndMs) this.runEnded(player);
    else if (left > 0 && (player.runs ?? 0) * this.runMs(player) + since >= this.totalMs(player)) this.finish(player);
  }

  /** Called with every frame, more often than the browser reports the time. */
  tick(): void {
    for (const player of [...this.players.values(), ...this.carried.keys()]) this.adjust(player);
  }

  /** What is seen in place of the poster of `id`. */
  picture(id: string): HTMLVideoElement | 'hidden' | undefined {
    const player = this.players.get(id);
    if (!player) return undefined;
    const playing = this.isPlaying(id);
    if (player.media.hideStopped && !playing) return 'hidden';
    const node = player.node;
    if (player.media.kind !== 'video' || !node || !('videoWidth' in node)) return undefined;
    // The poster again once it is over; a paused one keeps its frame.
    if (!playing && (player.over || node.ended || node.currentTime <= this.start(player) || node.currentTime >= this.end(player))) return undefined;
    return node.readyState >= 2 && node.videoWidth > 0 ? node : undefined;
  }

  /** What {@link picture} gives for every medium now, to last beyond `leave`. */
  stills(): Map<string, LivePicture> {
    const found = new Map<string, LivePicture>();
    for (const id of this.players.keys()) {
      const live = this.picture(id);
      if (live instanceof HTMLVideoElement) {
        const still = document.createElement('canvas');
        [still.width, still.height] = [live.videoWidth, live.videoHeight];
        still.getContext('2d')?.drawImage(live, 0, 0);
        found.set(id, still);
      } else if (live) found.set(id, live);
    }
    return found;
  }

  /** The video that fills the screen now. */
  get fullScreen(): HTMLVideoElement | undefined {
    for (const [id, { media }] of this.players) {
      if (!media.fullScreen || !this.isPlaying(id)) continue;
      const picture = this.picture(id);
      if (picture && picture !== 'hidden') return picture;
    }
    return undefined;
  }
}
