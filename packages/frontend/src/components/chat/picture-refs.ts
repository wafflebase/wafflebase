import type { ChatDocumentRefDto } from '@/api/chat';

/**
 * Whether a message's document ref draws as a picture after the body
 * (`message-images.tsx`) instead of an inline title chip
 * (docs/design/chat-link-previews.md § Inline images): an image document
 * that has a thumbnail. One without a thumbnail yet, a PDF and every other
 * type keep the chip.
 */
export function isPictureRef(ref: ChatDocumentRefDto): boolean {
  return ref.type === 'image' && !!ref.thumbnailVersion;
}
