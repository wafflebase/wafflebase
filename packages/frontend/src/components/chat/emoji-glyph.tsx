import { type CustomEmojiDto } from "@/api/chat-emoji";
import { resolveImageUrl } from "@/app/spreadsheet/image-upload";
import { cn } from "@/lib/utils";
import { resolveCustomKey, type CustomEmojiSet } from "./use-custom-emoji";

/**
 * One emoji wherever chat draws one: a Unicode emoji as text, a custom
 * emoji (`custom:<id>`) as its image sized to the surrounding text. A custom
 * key the workspace does not have draws nothing.
 */
export function EmojiGlyph({
  emoji,
  set,
  className,
}: {
  emoji: string;
  set: CustomEmojiSet;
  className?: string;
}) {
  const custom = resolveCustomKey(set, emoji);
  if (custom === undefined) return <>{emoji}</>;
  if (custom === null) return null;
  return <CustomEmojiImage emoji={custom} className={className} />;
}

/**
 * A custom emoji's image, `1em` square unless `className` sizes it. The URL
 * the API hands back is backend-relative, so it goes through the shared
 * `resolveImageUrl` like every other backend image URL the app renders.
 */
export function CustomEmojiImage({
  emoji,
  className,
}: {
  emoji: CustomEmojiDto;
  className?: string;
}) {
  return (
    <img
      src={resolveImageUrl(emoji.url)}
      alt={`:${emoji.name}:`}
      title={`:${emoji.name}:`}
      draggable={false}
      loading="lazy"
      className={cn(
        "custom-emoji inline-block size-[1em] object-contain align-[-0.125em]",
        className,
      )}
    />
  );
}
