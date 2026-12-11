import { CUSTOM_EMOJI_NAME } from "@wafflebase/core/emoji";
import { CUSTOM_EMOJI_TYPES, MAX_CUSTOM_EMOJI_BYTES } from "@/api/chat-emoji";
import {
  browserCodec,
  isAnimated,
  type ImageCodec,
} from "@/app/spreadsheet/image-downscale";

/*
 * What the Add emoji dialog checks and prepares before an upload
 * (docs/design/chat-custom-emoji.md § Limits). The server re-checks every
 * rule; these only save a round trip and keep the image small.
 */

/** Longest side a still emoji is stored at. */
export const CUSTOM_EMOJI_PX = 128;

/** The longest name `CUSTOM_EMOJI_NAME` admits. */
const NAME_MAX = 32;

/**
 * A name from an image's filename: its base, lowercased, every run of
 * characters a name cannot hold turned into one `-`, at most 32 long.
 * `Ship It!.png` → `ship-it`.
 */
export function emojiNameFromFilename(filename: string): string {
  return filename
    .replace(/\.[^./\\]+$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, NAME_MAX)
    .replace(/-+$/, "");
}

/** Why `name` cannot be used, or null when it can. */
export function emojiNameError(
  name: string,
  taken: ReadonlyMap<string, unknown>,
): string | null {
  if (!CUSTOM_EMOJI_NAME.test(name)) {
    return "Use 2 to 32 lowercase letters, numbers, hyphens or underscores.";
  }
  if (taken.has(name)) return `:${name}: is already in this workspace.`;
  return null;
}

/** Why `file` cannot be an emoji before any decoding, or null. */
export function emojiTypeError(file: Blob): string | null {
  return CUSTOM_EMOJI_TYPES.includes(file.type)
    ? null
    : "Use a PNG, GIF or WebP image.";
}

/** Why the prepared image is too heavy to upload, or null. */
export function emojiSizeError(file: Blob): string | null {
  return file.size > MAX_CUSTOM_EMOJI_BYTES
    ? "That image is too large. Emoji must be 256 KB or smaller."
    : null;
}

/**
 * Whether a still image of this size is shrunk before upload. An animated
 * image is never shrunk: a canvas keeps only its first frame.
 */
export function shouldDownscale(
  width: number,
  height: number,
  animated: boolean,
): boolean {
  return !animated && (width > CUSTOM_EMOJI_PX || height > CUSTOM_EMOJI_PX);
}

/** `width × height` scaled to fit a `max` square, keeping its shape. */
export function fitWithin(
  width: number,
  height: number,
  max = CUSTOM_EMOJI_PX,
): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height, 1));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * The bytes to upload for `file`: a still PNG or WebP over 128 px is
 * redrawn to fit 128 × 128 as a PNG; anything else (a GIF, an animated
 * WebP or APNG, a small image, one the browser cannot decode) goes as is.
 * Never throws.
 */
export async function prepareEmojiImage(
  file: File,
  codec: ImageCodec = browserCodec,
): Promise<File> {
  if (file.type === "image/gif") return file;
  let animated: boolean;
  try {
    animated = await isAnimated(file);
  } catch {
    return file;
  }
  if (animated) return file;
  let image;
  try {
    image = await codec.decode(file);
  } catch {
    return file;
  }
  try {
    if (!shouldDownscale(image.width, image.height, false)) return file;
    const size = fitWithin(image.width, image.height);
    const blob = await codec.encode(image, size.width, size.height, "image/png", 1);
    if (!blob || blob.type !== "image/png") return file;
    const base = file.name.replace(/\.[^./\\]+$/, "") || "emoji";
    return new File([blob], `${base}.png`, { type: "image/png" });
  } catch {
    return file;
  } finally {
    image.close?.();
  }
}
