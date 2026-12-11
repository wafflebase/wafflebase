import { fetchWithAuth } from "./auth";
import { assertOk } from "./http-error";
import { seg } from "./url";

/*
 * Workspace custom emoji (docs/design/chat-custom-emoji.md § REST). A
 * reaction names one as `custom:<id>`, a message body as `:name:`.
 */

const api = () => import.meta.env.VITE_BACKEND_API_URL;
const emojiBase = (workspaceId: string) =>
  `${api()}/workspaces/${seg(workspaceId)}/chat/emoji`;

export interface CustomEmojiDto {
  id: string;
  /** Without colons. */
  name: string;
  /** Backend-relative; pass through `customEmojiSrc` before rendering. */
  url: string;
  createdBy: { id: number; username: string } | null;
  createdAt: string;
}

/** Largest upload the server accepts. */
export const MAX_CUSTOM_EMOJI_BYTES = 256 * 1024;

/** Types the server accepts, sniffed from the bytes. */
export const CUSTOM_EMOJI_TYPES = ["image/png", "image/gif", "image/webp"];

/** The absolute URL an `<img>` loads a custom emoji from. */
export function customEmojiSrc(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  const base = (api() ?? "").replace(/\/$/, "");
  return `${base}${url.startsWith("/") ? url : `/${url}`}`;
}

/**
 * A workspace's custom emoji, by name. A backend from before custom emoji
 * has no such route; that reads as none.
 */
export async function fetchCustomEmoji(
  workspaceId: string,
): Promise<CustomEmojiDto[]> {
  const res = await fetchWithAuth(emojiBase(workspaceId));
  if (res.status === 404) return [];
  await assertOk(res, "Couldn't load custom emoji");
  const body: { emoji: CustomEmojiDto[] } = await res.json();
  return body.emoji;
}

/** Upload `file` as `:name:`; a 400/409 keeps the server's own words. */
export async function uploadCustomEmoji(
  workspaceId: string,
  name: string,
  file: Blob,
  filename = "emoji",
): Promise<CustomEmojiDto> {
  const form = new FormData();
  form.append("name", name);
  form.append("file", file, filename);
  const res = await fetchWithAuth(emojiBase(workspaceId), {
    method: "POST",
    body: form,
  });
  await assertOk(res, "Couldn't upload the emoji", {
    statusMessages: {
      413: "That image is too large. Emoji must be 256 KB or smaller.",
      429: "You're uploading too quickly. Wait a moment and try again.",
    },
  });
  return res.json();
}

/** Delete a custom emoji (its uploader or the workspace owner). */
export async function deleteCustomEmoji(
  workspaceId: string,
  id: string,
): Promise<void> {
  const res = await fetchWithAuth(`${emojiBase(workspaceId)}/${seg(id)}`, {
    method: "DELETE",
  });
  await assertOk(res, "Couldn't delete the emoji", {
    statusMessages: {
      403: "Only the person who added this emoji or the workspace owner can delete it.",
    },
  });
}
