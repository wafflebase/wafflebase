import {
  useRef,
  useState,
  type KeyboardEvent,
  type SyntheticEvent,
} from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import { ChevronLeft, ChevronRight, ImageOff, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { routerBasename } from './chat/document-link';
import { PhotoStage } from './image-lightbox-stage';
import { imageLightboxMessages } from './image-lightbox.messages';

export interface LightboxItem {
  /** Stable per item: keys the image, so its fallback state resets on step. */
  id: string;
  /** Shown in the footer and used as the image's alt text. */
  title: string;
  src: string;
  /** Tried once when `src` fails to load (e.g. the original behind a
   *  thumbnail). */
  fallbackSrc?: string;
  /** Where "Open" goes. A root-relative path (no router basename) is routed
   *  in place; anything else is an external URL opened in a new tab. */
  openHref?: string;
}

/** The image, `src` first and then `fallbackSrc`, else a "couldn't load" note. */
function LightboxImage({ item }: { item: LightboxItem }) {
  const candidates = item.fallbackSrc
    ? [item.src, item.fallbackSrc]
    : [item.src];
  const [failed, setFailed] = useState(0);
  const src = candidates[failed];
  if (!src) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 text-muted-foreground">
        <ImageOff className="h-16 w-16 stroke-1" aria-hidden />
        <p className="text-sm">{imageLightboxMessages().unavailable}</p>
      </div>
    );
  }
  return (
    <img
      key={src}
      src={src}
      alt={item.title}
      decoding="async"
      draggable={false}
      onError={() => setFailed((n) => n + 1)}
      // The app turns the touch callout off app-wide; a hold on the image
      // itself should still offer Save Image.
      className="h-full w-full object-contain [-webkit-touch-callout:default]"
    />
  );
}

/** "Open": routed in place for an in-app path, a new tab otherwise. */
function OpenLink({
  href,
  onNavigate,
}: {
  href: string;
  onNavigate: () => void;
}) {
  const routed = useInRouterContext();
  const label = imageLightboxMessages().open;
  const inApp = href.startsWith('/') && !href.startsWith('//');
  return (
    <Button asChild className="shrink-0">
      {inApp && routed ? (
        <Link to={href} onClick={onNavigate}>
          {label}
        </Link>
      ) : inApp ? (
        <a href={`${routerBasename()}${href}`}>{label}</a>
      ) : (
        <a href={href} target="_blank" rel="noopener noreferrer">
          {label}
        </a>
      )}
    </Button>
  );
}

const stop = (event: SyntheticEvent) => event.stopPropagation();

/**
 * React events from a portal bubble through the component tree, so without
 * this a tap, long press or key in the lightbox would also reach the chat
 * row that renders it (select on tap, the touch action sheet, row keys).
 */
const ISOLATE = {
  onClick: stop,
  onKeyDown: stop,
  onPointerDown: stop,
  onContextMenu: stop,
  onTouchStart: stop,
  onTouchMove: stop,
  onTouchEnd: stop,
  onTouchCancel: stop,
};

/**
 * A lightbox over a list of images — a chat message's pictures, an image
 * link preview. The QuickLook shape (`app/documents/quick-look.tsx`): ←/→
 * step through `items` (clamped at both ends), Esc closes, prev/next/close
 * buttons over the picture, and a footer with the title and "Open" when the
 * item has somewhere to go. Touch zooms, swipes and drags to close
 * (`PhotoStage`).
 *
 * Controlled entirely by `index`: null is closed. On a phone the dialog fills
 * the screen inside the safe areas; from `sm` up it is a centered panel.
 */
export function ImageLightbox({
  items,
  index,
  onIndexChange,
}: {
  items: LightboxItem[];
  index: number | null;
  onIndexChange: (index: number | null) => void;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  const item = index !== null ? items[index] : undefined;
  const hasPrev = index !== null && index > 0;
  const hasNext = index !== null && index < items.length - 1;
  const t = imageLightboxMessages();

  const step = (delta: -1 | 1) => {
    if (index === null || items.length === 0) return;
    const next = Math.min(items.length - 1, Math.max(0, index + delta));
    if (next !== index) onIndexChange(next);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      step(-1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      step(1);
    }
  };

  return (
    <div className="contents" {...ISOLATE}>
      <Dialog
        open={!!item}
        onOpenChange={(open) => {
          if (!open) onIndexChange(null);
        }}
      >
        {item && (
          <DialogContent
            ref={contentRef}
            onKeyDown={handleKeyDown}
            // Focus the panel, not its first button, so the first Enter does
            // not press "Close" and the arrows step from the first keystroke.
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              contentRef.current?.focus();
            }}
            // Full screen on a phone: the stock corner ✕ would sit under the
            // status bar. Ours lives in the picture pane, below the safe area.
            showCloseButton={false}
            {...(items.length > 1 ? {} : { 'aria-describedby': undefined })}
            className="flex h-dvh max-h-dvh max-w-full flex-col gap-0 rounded-none p-0 pt-[var(--safe-top)] pb-[var(--safe-bottom)] outline-none sm:h-[min(85dvh,52rem)] sm:max-h-[min(85dvh,52rem)] sm:max-w-4xl sm:rounded-xl sm:pt-0 sm:pb-0"
          >
            <PhotoStage
              itemKey={item.id}
              onStep={step}
              onClose={() => onIndexChange(null)}
              hasPrevious={hasPrev}
              hasNext={hasNext}
              controls={
                <>
                  <DialogClose asChild>
                    <Button
                      variant="secondary"
                      size="icon"
                      aria-label={t.close}
                      className="absolute top-3 right-3 rounded-full opacity-80 hover:opacity-100"
                    >
                      <X />
                    </Button>
                  </DialogClose>
                  {hasPrev && (
                    <Button
                      variant="secondary"
                      size="icon"
                      aria-label={t.previous}
                      onClick={() => step(-1)}
                      className="absolute top-1/2 left-3 -translate-y-1/2 rounded-full opacity-80 hover:opacity-100"
                    >
                      <ChevronLeft />
                    </Button>
                  )}
                  {hasNext && (
                    <Button
                      variant="secondary"
                      size="icon"
                      aria-label={t.next}
                      onClick={() => step(1)}
                      className="absolute top-1/2 right-3 -translate-y-1/2 rounded-full opacity-80 hover:opacity-100"
                    >
                      <ChevronRight />
                    </Button>
                  )}
                </>
              }
            >
              <LightboxImage item={item} />
            </PhotoStage>
            <div className="flex items-center justify-between gap-3 border-t px-4 py-3">
              <div className="flex min-w-0 flex-col gap-1">
                <DialogTitle className="truncate leading-normal">
                  {item.title}
                </DialogTitle>
                {items.length > 1 && (
                  <DialogDescription className="text-xs">
                    {t.position((index ?? 0) + 1, items.length)}
                  </DialogDescription>
                )}
              </div>
              {item.openHref && (
                <OpenLink
                  href={item.openHref}
                  onNavigate={() => onIndexChange(null)}
                />
              )}
            </div>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
