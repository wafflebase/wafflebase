import { useMemo, useState } from 'react';
import { ImageOff } from 'lucide-react';
import {
  thumbHashToApproximateAspectRatio,
  thumbHashToDataURL,
} from 'thumbhash';
import type { ChatDocumentRefDto } from '@/api/chat';
import { fileUrl } from '@/api/files';
import { thumbnailUrl } from '@/api/thumbnails';
import { ImageLightbox, type LightboxItem } from '@/components/image-lightbox';
import { buildDocumentPath } from './document-link';
import { isPictureRef } from './picture-refs';

/** A lone picture's box, and each one's when a message shares several. */
const SINGLE = { maxWidth: 360, maxHeight: 320 };
const MULTIPLE = { maxWidth: 240, maxHeight: 160 };
/** Past these a panorama or a long screenshot is cropped, not a sliver. */
const MIN_RATIO = 1 / 3;
const MAX_RATIO = 3;
/** Before the hash is known (an older backend sends none). */
const DEFAULT_RATIO = 4 / 3;

interface Decoded {
  placeholder: string | null;
  ratio: number;
}

/**
 * Decoded ThumbHashes, keyed by the base64 hash: a log re-renders its rows
 * on every event, and decoding is not free. Bounded for a long session.
 */
const decoded = new Map<string, Decoded>();
const MAX_DECODED = 500;

function decodeHash(hash: string | null | undefined): Decoded {
  if (!hash) return { placeholder: null, ratio: DEFAULT_RATIO };
  const cached = decoded.get(hash);
  if (cached) return cached;
  let value: Decoded;
  try {
    const bytes = Uint8Array.from(atob(hash), (c) => c.charCodeAt(0));
    value = {
      placeholder: thumbHashToDataURL(bytes),
      ratio: thumbHashToApproximateAspectRatio(bytes),
    };
  } catch {
    value = { placeholder: null, ratio: DEFAULT_RATIO };
  }
  if (decoded.size >= MAX_DECODED) decoded.clear();
  decoded.set(hash, value);
  return value;
}

/**
 * One picture: the `lg` thumbnail on its versioned, immutably cached URL,
 * the original when that fails, and the ThumbHash underneath until either
 * arrives. The box is sized from the hash before anything loads, so the log
 * does not jump when the picture lands.
 */
function Picture({
  docRef,
  box,
  tabbable,
  onOpen,
}: {
  docRef: ChatDocumentRefDto;
  box: typeof SINGLE;
  tabbable: boolean;
  onOpen: () => void;
}) {
  const { placeholder, ratio: raw } = useMemo(
    () => decodeHash(docRef.thumbnailHash),
    [docRef.thumbnailHash],
  );
  const ratio = Math.min(MAX_RATIO, Math.max(MIN_RATIO, raw));
  const width = Math.round(Math.min(box.maxWidth, box.maxHeight * ratio));
  const candidates = [
    thumbnailUrl(docRef.documentId, 'lg', docRef.thumbnailVersion ?? ''),
    fileUrl(docRef.documentId),
  ];
  const [failed, setFailed] = useState(0);
  const [loaded, setLoaded] = useState<string | null>(null);
  const src = candidates[failed];

  return (
    <button
      type="button"
      tabIndex={tabbable ? 0 : -1}
      onClick={onOpen}
      data-message-image={docRef.documentId}
      title={docRef.title}
      className="relative flex max-w-full shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted bg-cover bg-center outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      style={{
        width,
        aspectRatio: ratio,
        // Only until the picture arrives: under a transparent PNG it would
        // leave a blurred halo.
        backgroundImage:
          placeholder && src && loaded !== src
            ? `url(${placeholder})`
            : undefined,
      }}
    >
      {src ? (
        <img
          key={src}
          src={src}
          alt={docRef.title}
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(src)}
          onError={() => setFailed((n) => n + 1)}
          className="h-full w-full object-cover"
        />
      ) : (
        <>
          <ImageOff
            className="size-8 stroke-1 text-muted-foreground"
            aria-hidden
          />
          <span className="sr-only">{docRef.title}</span>
        </>
      )}
    </button>
  );
}

/**
 * The pictures a message shares (docs/design/chat-link-previews.md § Inline
 * images): each image document with a thumbnail, drawn after the body in
 * place of its inline chip (`isPictureRef`). A click opens the lightbox over
 * this message's pictures at that one; "Open" there goes to the document,
 * with the chat panel on `channelId` when given.
 */
export function MessageImages({
  refs,
  tabbable,
  channelId,
}: {
  refs: ChatDocumentRefDto[];
  tabbable: boolean;
  channelId?: string;
}) {
  const pictures = refs.filter(isPictureRef);
  const [index, setIndex] = useState<number | null>(null);
  if (pictures.length === 0) return null;
  const box = pictures.length === 1 ? SINGLE : MULTIPLE;
  const items: LightboxItem[] = pictures.map((ref) => ({
    id: ref.documentId,
    title: ref.title,
    // The original reads best full size; the thumbnail stands in if not.
    src: fileUrl(ref.documentId),
    fallbackSrc: thumbnailUrl(ref.documentId, 'lg', ref.thumbnailVersion ?? ''),
    openHref: buildDocumentPath(
      { id: ref.documentId, type: ref.type },
      { chat: channelId, at: ref.anchor },
    ),
  }));

  return (
    <div className="mt-1 flex min-w-0 basis-full flex-wrap gap-2">
      {pictures.map((ref, i) => (
        <Picture
          key={ref.documentId}
          docRef={ref}
          box={box}
          tabbable={tabbable}
          onOpen={() => setIndex(i)}
        />
      ))}
      <ImageLightbox items={items} index={index} onIndexChange={setIndex} />
    </div>
  );
}
