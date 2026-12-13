import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { thumbHashToDataURL } from "thumbhash";
import { thumbnailUrl, type ThumbnailSize } from "@/api/thumbnails";
import type { Document } from "@/types/documents";
import { typeMeta } from "./document-type-meta";

/**
 * Decoded ThumbHash placeholders, keyed by the base64 hash. A list re-renders
 * every row on each data change; decoding is a few hundred microseconds per
 * hash, so it runs once per hash rather than once per render. Bounded so a
 * long session browsing many folders cannot grow it without limit.
 */
const placeholders = new Map<string, string | null>();
const MAX_PLACEHOLDERS = 1000;

/** The ThumbHash as a data URL, or null for a missing or malformed hash. */
function thumbHashPlaceholder(
  hash: string | null | undefined,
): string | null {
  if (!hash) return null;
  const cached = placeholders.get(hash);
  if (cached !== undefined) return cached;
  let url: string | null = null;
  try {
    const bytes = Uint8Array.from(atob(hash), (c) => c.charCodeAt(0));
    url = thumbHashToDataURL(bytes);
  } catch {
    url = null;
  }
  if (placeholders.size >= MAX_PLACEHOLDERS) placeholders.clear();
  placeholders.set(hash, url);
  return url;
}

/** Types whose thumbnail the list can render from the stored blob itself. */
const BACKFILLABLE = new Set(["image", "pdf"]);

/**
 * Delay before a failed image is asked for once more. The `<img>` rides the
 * access cookie and gets none of `fetchWithAuth`'s refresh-and-retry, so a
 * load that lands just as the cookie expires fails; by the time this passes
 * the list's next poll has refreshed the session.
 */
export const IMAGE_RETRY_MS = 6000;

/**
 * A document's preview (docs/design/document-thumbnails.md): `sm` for list
 * rows, `lg` for grid cards and quick look.
 *
 * With a stored thumbnail it is a plain `<img>` on the versioned, immutably
 * cached URL — no fetch and no object URL in component state — so a remount
 * (a list re-render, a view toggle) is a browser cache hit, not the icon
 * flash and full re-download the old blob-URL thumbnail did every poll. The
 * ThumbHash paints underneath while the image decodes.
 *
 * Without one it shows the type icon on a tinted surface. An image or PDF
 * renders its own thumbnail once it scrolls into view
 * (`backfillBlobThumbnail` dedupes, rate-limits and never retries a
 * failure), and the refreshed list row then carries the version. Scrolling it
 * away again before it starts, or while it downloads, cancels it — unless
 * another tile of the same document is still on screen and sharing it.
 */
export function DocThumbnail({
  doc,
  size,
  className = "",
  backfill,
  token,
}: {
  doc: Document;
  size: ThumbnailSize;
  className?: string;
  /** Whether this viewer may generate a missing image/PDF thumbnail.
   *  Defaults to every signed-in viewer (no share `token`): any workspace
   *  member may upload a preview — the PUT's gate is membership, not
   *  `canManage` — while an anonymous upload would bounce to the login
   *  page. */
  backfill?: boolean;
  /** Share-link token, for an anonymous viewer. */
  token?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Read softly: a bare render (a test, a share page) has no provider, and
  // the backfill only needs the client to patch cached lists early.
  const queryClient = useContext(QueryClientContext);
  const version = doc.thumbnailVersion ?? null;
  // Keyed by version, so a new write gets a fresh try without an effect to
  // reset them: the version whose first load failed and is being retried,
  // and the version whose retry failed too (the icon from then on).
  const [retriedVersion, setRetriedVersion] = useState<string | null>(null);
  const [failedVersion, setFailedVersion] = useState<string | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (retryTimer.current) clearTimeout(retryTimer.current);
    },
    [],
  );
  const placeholder = useMemo(
    () => thumbHashPlaceholder(doc.thumbnailHash),
    [doc.thumbnailHash],
  );
  const showImage = version !== null && failedVersion !== version;
  const src =
    version === null
      ? null
      : thumbnailUrl(String(doc.id), size, version, token) +
        (retriedVersion === version ? "&r=1" : "");
  const onImageError = () => {
    if (retriedVersion === version) {
      setFailedVersion(version);
      return;
    }
    if (retryTimer.current) return;
    retryTimer.current = setTimeout(() => {
      retryTimer.current = null;
      setRetriedVersion(version);
    }, IMAGE_RETRY_MS);
  };

  const wantsBackfill =
    version === null &&
    BACKFILLABLE.has(doc.type) &&
    (backfill ?? token === undefined);
  // Read through a ref so a list poll handing over a fresh `doc` object does
  // not tear the observer down and cancel a download in progress.
  const docRef = useRef(doc);
  useEffect(() => {
    docRef.current = doc;
  });
  const docId = String(doc.id);
  useEffect(() => {
    const el = ref.current;
    if (!wantsBackfill || !el) return;
    if (typeof IntersectionObserver === "undefined") return;
    // Interest lasts while the box is on screen: leaving it (or unmounting)
    // aborts the attempt, so a fast scroll past a folder of legacy files
    // does not leave a download queued for every one.
    let interest: AbortController | null = null;
    const observer = new IntersectionObserver((entries) => {
      const visible = entries[entries.length - 1]?.isIntersecting ?? false;
      if (!visible) {
        interest?.abort();
        interest = null;
        return;
      }
      if (interest) return;
      const current = new AbortController();
      interest = current;
      // Loaded on demand: the generator pulls in pdf.js, which a list
      // whose thumbnails all exist should never download.
      // A failed chunk load just leaves the icon; the next visit retries.
      // With the client bound, the new version lands in the cached list at
      // once instead of on the next poll.
      import("@/lib/document-thumbnail")
        .then((m) => {
          if (current.signal.aborted) return null;
          if (queryClient) m.bindThumbnailQueryClient(queryClient);
          return m.backfillBlobThumbnail(docRef.current, current.signal);
        })
        .catch(() => {});
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      interest?.abort();
    };
  }, [wantsBackfill, docId, queryClient]);

  const { Icon, color } = typeMeta(doc.type);
  // A photo fills its box; a page (PDF, doc, slide) is shown whole.
  const fit =
    size === "sm" || doc.type === "image"
      ? "object-cover object-top"
      : "object-contain";

  return (
    <div
      ref={ref}
      className={`relative flex shrink-0 items-center justify-center overflow-hidden bg-muted bg-cover bg-center ${className}`}
      // The placeholder stands in only until the image arrives: left under a
      // letterboxed page or a transparent PNG it would smear a blurred halo
      // where the surface should be plain.
      style={
        showImage && placeholder && loadedSrc !== src
          ? { backgroundImage: `url(${placeholder})` }
          : undefined
      }
    >
      {showImage && src ? (
        <img
          data-testid="doc-thumbnail-img"
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className={`h-full w-full ${fit}`}
          onLoad={() => setLoadedSrc(src)}
          onError={onImageError}
        />
      ) : (
        <span aria-hidden className="contents">
          <Icon
            className={`${size === "sm" ? "h-5 w-5" : "h-10 w-10"} ${color}`}
          />
        </span>
      )}
    </div>
  );
}
