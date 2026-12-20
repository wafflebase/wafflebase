import { useState, type CSSProperties } from "react";
import { IconX } from "@tabler/icons-react";
import { toast } from "sonner";

import type { ChatUnfurlDto } from "@/api/chat";
import { userFacingError } from "@/api/http-error";
import { resolveImageUrl } from "@/app/spreadsheet/image-upload";
import { ImageLightbox, type LightboxItem } from "@/components/image-lightbox";
import { cn } from "@/lib/utils";
import type { ChatLine } from "./chat-cache";
import { messageMessages } from "./message.messages";
import { useDismissUnfurl } from "./use-chat";

/** Widest a preview image draws, and tallest, in CSS px. */
const IMAGE_MAX = 360;

const LINK_CLASS =
  "rounded-sm text-sm font-medium text-link underline-offset-2 break-words outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** Only an `http(s)` link gets a card; the server sends nothing else. */
function isWebUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

/**
 * The image's src on this backend, or null. Previews are re-hosted so the
 * reader's browser never fetches a third-party host; anything that is not a
 * backend-relative path is dropped rather than loaded.
 */
function imageSrc(unfurl: ChatUnfurlDto): string | null {
  const path = unfurl.imageUrl;
  if (!path || !path.startsWith("/") || path.startsWith("//")) return null;
  return resolveImageUrl(path);
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** A linked image's name: the last segment of its path, else its host. */
function fileNameOf(url: string): string {
  try {
    const u = new URL(url);
    const last = u.pathname.split("/").filter(Boolean).pop();
    if (last) {
      try {
        return decodeURIComponent(last);
      } catch {
        return last;
      }
    }
    return u.host;
  } catch {
    return url;
  }
}

/**
 * The box an image draws in before it loads, so the log does not jump:
 * its own aspect ratio, no wider or taller than `IMAGE_MAX`. Without
 * dimensions it gets a fixed box and is cropped into it.
 */
function imageBox(unfurl: ChatUnfurlDto): {
  style?: CSSProperties;
  className: string;
} {
  const w = unfurl.imageWidth;
  const h = unfurl.imageHeight;
  if (w && h && w > 0 && h > 0) {
    const width = Math.max(1, Math.round(Math.min(w, IMAGE_MAX, (IMAGE_MAX * w) / h)));
    return {
      style: { aspectRatio: `${w} / ${h}`, width: `${width}px` },
      className: "h-auto max-w-full",
    };
  }
  return {
    className: "h-60 w-full max-w-[360px] object-cover",
  };
}

function PreviewImage({
  unfurl,
  src,
  onError,
}: {
  unfurl: ChatUnfurlDto;
  src: string;
  onError: () => void;
}) {
  const box = imageBox(unfurl);
  return (
    <img
      src={src}
      onError={onError}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      style={box.style}
      className={cn("block rounded-md bg-muted", box.className)}
    />
  );
}

/**
 * Previews of a message's external links, after its body
 * (docs/design/chat-link-previews.md § Rendering): each a block under the
 * quote rule. Every field came from a fetched page, so it renders only as
 * text nodes. The author can remove one with its `×`.
 */
export function LinkUnfurls({
  message,
  me,
  workspaceId,
  tabbable,
}: {
  message: ChatLine;
  me: number;
  workspaceId: string;
  tabbable: boolean;
}) {
  const t = messageMessages().unfurl;
  const dismiss = useDismissUnfurl(workspaceId);
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set());
  const [lightbox, setLightbox] = useState<{
    items: LightboxItem[];
    index: number | null;
  }>({ items: [], index: null });

  const cards = (message.unfurls ?? []).filter((u) => isWebUrl(u.url));
  if (cards.length === 0) return null;

  const mine =
    !!message.author &&
    message.author.id === me &&
    !message.deleted &&
    !message.localState;
  const tabIndex = tabbable ? undefined : -1;

  const remove = (url: string) =>
    dismiss.mutate(
      { message, url },
      {
        onError: (err) => toast.error(userFacingError(err, t.removeFailed)),
      },
    );

  return (
    <div className="mt-1 flex basis-full flex-col gap-1.5">
      {cards.map((unfurl) => {
        // An image that will not load (its object gone, storage down)
        // leaves no empty box behind.
        const src = broken.has(unfurl.url) ? null : imageSrc(unfurl);
        const markBroken = () =>
          setBroken((prev) => new Set(prev).add(unfurl.url));
        const host = hostOf(unfurl.url);
        const label = unfurl.title?.trim() || host;
        let content;
        if (unfurl.kind === "image" && !src && broken.has(unfurl.url)) {
          content = (
            <a
              href={unfurl.url}
              target="_blank"
              rel="noopener noreferrer"
              tabIndex={tabIndex}
              className={LINK_CLASS}
            >
              {fileNameOf(unfurl.url)}
            </a>
          );
        } else if (unfurl.kind === "image") {
          if (!src) return null;
          const name = fileNameOf(unfurl.url);
          content = (
            <button
              type="button"
              tabIndex={tabIndex}
              aria-label={t.viewImage(name)}
              onClick={() =>
                setLightbox({
                  items: [
                    { id: unfurl.url, title: name, src, openHref: unfurl.url },
                  ],
                  index: 0,
                })
              }
              className="block max-w-full cursor-zoom-in rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <PreviewImage unfurl={unfurl} src={src} onError={markBroken} />
            </button>
          );
        } else {
          const description = unfurl.description?.trim();
          const siteName = unfurl.siteName?.trim();
          content = (
            <>
              {/* The real host always shows: a page chooses its own site
                  name and title, so neither proves where the link goes. */}
              <p className="truncate text-xs text-muted-foreground">
                {siteName && siteName.toLowerCase() !== host.toLowerCase()
                  ? `${siteName} · ${host}`
                  : host}
              </p>
              <a
                href={unfurl.url}
                target="_blank"
                rel="noopener noreferrer"
                tabIndex={tabIndex}
                className={cn(LINK_CLASS, "line-clamp-2")}
              >
                {label}
              </a>
              {description && (
                <p className="line-clamp-3 text-sm break-words text-muted-foreground">
                  {description}
                </p>
              )}
              {src && (
                // The title is the keyboard and screen-reader way in; the
                // picture is only a bigger target for a pointer.
                <a
                  href={unfurl.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  tabIndex={-1}
                  aria-hidden
                  className="mt-1 block w-fit max-w-full"
                >
                  <PreviewImage unfurl={unfurl} src={src} onError={markBroken} />
                </a>
              )}
            </>
          );
        }
        return (
          <div
            key={unfurl.url}
            data-unfurl-url={unfurl.url}
            className={cn(
              "group/unfurl relative flex max-w-[420px] min-w-0 flex-col items-start gap-0.5 border-l border-muted-foreground/40 pl-3",
              mine && "pr-8 pointer-coarse:pr-10",
            )}
          >
            {content}
            {mine && (
              <button
                type="button"
                tabIndex={tabIndex}
                aria-label={t.remove(
                  unfurl.kind === "image" ? fileNameOf(unfurl.url) : label,
                )}
                onClick={() => remove(unfurl.url)}
                className={cn(
                  "absolute top-0 right-0 flex size-6 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  "opacity-0 group-hover/unfurl:opacity-100 group-focus-within/unfurl:opacity-100 pointer-coarse:size-9 pointer-coarse:opacity-100",
                )}
              >
                <IconX className="size-3.5" aria-hidden />
              </button>
            )}
          </div>
        );
      })}
      {lightbox.items.length > 0 && (
        <ImageLightbox
          items={lightbox.items}
          index={lightbox.index}
          onIndexChange={(index) => setLightbox((s) => ({ ...s, index }))}
        />
      )}
    </div>
  );
}
