import { useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { LOCALE_NAMES } from "@wafflebase/core/i18n";
import { isImeKeyEvent, matchesCombo } from "@wafflebase/core/keymap";
import { LayoutTemplate } from "lucide-react";
import {
  browseTemplates,
  TEMPLATE_LOCALES,
  type TemplateBrowsePage,
  type TemplateCard,
  type TemplateLocale,
} from "@/api/templates";
import { isAuthExpiredError } from "@/api/auth";
import { imageUrl } from "@/api/images";
import { typeMeta, TYPE_OPTIONS } from "@/app/documents/document-type-meta";
import { ListEmptyState } from "@/app/documents/list-empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { TemplateCategoryItems } from "@/components/template-category-items";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { WbButton } from "@/app/home/primitives/wb-button";
import { cn } from "@/lib/utils";
import { useBrandFonts } from "@/lib/brand-fonts";
import { defaultTemplateLocale } from "./default-template-locale";
import { templateCategoryLabel, templatesMessages } from "./messages";

/** `Select` has no empty-string value, so "no facet" needs a sentinel. */
const ANY = "__any__";


/**
 * Which visual language the grid speaks.
 *
 * `"app"` is the product's own chrome — shadcn tokens, square cards — and is
 * the default because two of the three mounts (the workspace Templates tab and
 * the New-from-template dialog) are *inside* the app, where marketing styling
 * would be a foreign object.
 *
 * `"marketing"` is the landing page's `--wb-*` skin, used by the public
 * gallery at `/templates`, which sits in front of the product beside `/`.
 *
 * The split is presentation only: the query, the facets, keyset paging and the
 * `onSelect` contract stay one implementation under both.
 */
export type GallerySkin = "app" | "marketing";

/** The paper-card lift shared with the landing page's use-case cards. */
const PAPER_SHADOW =
  "0 1px 0 rgba(42,30,18,0.04), 0 12px 28px -16px rgba(42,30,18,0.18)";

/**
 * The template gallery grid — the one browsing surface behind the workspace
 * Templates tab, the New-from-template picker, and (Phase 3) the public
 * gallery. See docs/design/template-gallery.md.
 *
 * Cards carry **no preview token** — the collection endpoint does not return
 * one. Opening a card is what fetches it, which is why `onSelect` hands back
 * the card rather than anything capability-bearing.
 */
/**
 * Marks the gallery search while Esc has something to clear, so a host
 * dialog can leave that Esc to the field instead of closing.
 */
export const GALLERY_SEARCH_CLEARABLE = "clearable";

/**
 * Arrow keys move focus among the cards: ←/→ to the previous/next card,
 * ↑/↓ a row up or down (as many cards as fit on the first row).
 */
function moveAmongCards(e: ReactKeyboardEvent<HTMLElement>) {
  if (e.defaultPrevented || isImeKeyEvent(e.nativeEvent)) return;
  const step = (
    [
      ["ArrowLeft", -1],
      ["ArrowRight", 1],
      ["ArrowUp", "up"],
      ["ArrowDown", "down"],
    ] as const
  ).find(([key]) => matchesCombo(e, { key }))?.[1];
  if (step === undefined) return;
  const cards = Array.from(
    e.currentTarget.querySelectorAll<HTMLElement>("[data-gallery-card-focus]"),
  );
  const from = cards.findIndex((c) => c === e.target);
  if (from < 0) return;
  let delta: number;
  if (typeof step === "number") {
    delta = step;
  } else {
    const firstTop = cards[0].getBoundingClientRect().top;
    const columns = Math.max(
      1,
      cards.filter((c) => c.getBoundingClientRect().top === firstTop).length,
    );
    delta = step === "up" ? -columns : columns;
  }
  const to = cards[from + delta];
  if (!to) return;
  e.preventDefault();
  to.focus();
}

export function TemplateGallery({
  scope,
  workspaceId,
  onSelect,
  selectLabel,
  emptyHint,
  skin = "app",
  initialType,
}: {
  scope: "workspace" | "public";
  workspaceId?: string;
  onSelect: (card: TemplateCard) => void;
  selectLabel: string;
  emptyHint?: string;
  skin?: GallerySkin;
  /**
   * The document-type facet to open on, e.g. `"board"` from the empty
   * board's "Start from a template". Ignored unless it is a known type.
   */
  initialType?: string | null;
}) {
  // The gallery is a brand surface wherever it mounts — the public
  // /templates page, the workspace Templates tab, the new-from-template
  // dialog — so it asks for the brand faces itself rather than relying on
  // the route.
  useBrandFonts();
  const marketing = skin === "marketing";
  const [type, setType] = useState(() =>
    initialType && (TYPE_OPTIONS as readonly string[]).includes(initialType)
      ? initialType
      : ANY,
  );
  const [category, setCategory] = useState(ANY);
  // A workspace's own templates are never filtered by default: they are its
  // members' work, whatever language they are in.
  const [locale, setLocale] = useState<TemplateLocale | typeof ANY>(() =>
    scope === "public" ? (defaultTemplateLocale() ?? ANY) : ANY,
  );
  const [sort, setSort] = useState<"popular" | "recent">("popular");
  const [q, setQ] = useState("");
  const [submittedQ, setSubmittedQ] = useState("");

  const query = useInfiniteQuery<TemplateBrowsePage>({
    queryKey: [
      "templates",
      scope,
      workspaceId,
      type,
      category,
      locale,
      sort,
      submittedQ,
    ],
    queryFn: ({ pageParam }) =>
      browseTemplates({
        scope,
        workspaceId,
        ...(type !== ANY ? { type } : {}),
        ...(category !== ANY ? { category } : {}),
        ...(locale !== ANY ? { locale } : {}),
        sort,
        ...(submittedQ ? { q: submittedQ } : {}),
        ...(pageParam ? { cursor: pageParam as string } : {}),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: scope === "public" || !!workspaceId,
  });

  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const t = templatesMessages().gallery;

  // The shadcn `Input`/`Select` primitives stay under both skins — rewriting
  // Radix's Select internals for the sake of a border would be out of all
  // proportion to the difference it makes. They just borrow the paper surface,
  // and in the marketing skin the pill shape and 40px (44px coarse) height of the `WbButton`
  // beside them, so the row reads as one set of controls rather than square
  // app fields next to a brand pill. (`data-[size=default]:` because that is
  // the selector the Select trigger sets its own height through.)
  const field = marketing
    ? "h-10 data-[size=default]:h-10 pointer-coarse:h-11 data-[size=default]:pointer-coarse:h-11 rounded-full px-4 border-[color:var(--wb-rule)] bg-[color:var(--wb-paper)] text-[color:var(--wb-ink)]"
    : "";

  return (
    <div className="space-y-4">
      {/*
        On a phone the filters stack as a grid — search with its button on
        one full-width row, then the facets and sort two to a row — rather
        than fixed-width boxes wrapping wherever they fall.
        From sm up they sit in one wrapping row at their fixed widths.
      */}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setSubmittedQ(q.trim());
          }}
        >
          <Input
            enterKeyHint="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              // Esc clears the search first; only an empty search lets it
              // reach the dialog around the gallery (see
              // `GALLERY_SEARCH_CLEARABLE`).
              if (!matchesCombo(e, { key: "Escape" })) return;
              if (isImeKeyEvent(e.nativeEvent) || (!q && !submittedQ)) return;
              e.preventDefault();
              e.stopPropagation();
              setQ("");
              setSubmittedQ("");
            }}
            data-template-search={
              q || submittedQ ? GALLERY_SEARCH_CLEARABLE : undefined
            }
            placeholder={t.search}
            className={cn("flex-1 sm:w-56 sm:flex-none", field)}
            aria-label={t.search}
          />
          {marketing ? (
            <WbButton
              type="submit"
              variant="ghost"
              className="h-10 py-0 pointer-coarse:h-11"
            >
              {t.searchButton}
            </WbButton>
          ) : (
            // Default size, not `sm`: it matches the 36px input beside it.
            <Button type="submit" variant="outline">
              {t.searchButton}
            </Button>
          )}
        </form>

        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(9rem,100%),1fr))] gap-2 sm:flex sm:items-center">
          <Select value={type} onValueChange={setType}>
            <SelectTrigger
              className={cn("w-full sm:w-36", field)}
              aria-label={t.documentType}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>{t.allTypes}</SelectItem>
              {TYPE_OPTIONS.map((option) => (
                <SelectItem key={option} value={option}>
                  {typeMeta(option).label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger
              className={cn("w-full sm:w-44", field)}
              aria-label={t.category}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>{t.allCategories}</SelectItem>
              <TemplateCategoryItems />
            </SelectContent>
          </Select>

          <Select
            value={locale}
            onValueChange={(v) => setLocale(v as TemplateLocale | typeof ANY)}
          >
            <SelectTrigger
              className={cn("w-full sm:w-36", field)}
              aria-label={t.language}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>{t.allLanguages}</SelectItem>
              {TEMPLATE_LOCALES.map((option) => (
                <SelectItem key={option} value={option}>
                  {LOCALE_NAMES[option]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={sort}
            onValueChange={(v) => setSort(v as "popular" | "recent")}
          >
            <SelectTrigger
              className={cn("w-full sm:w-36", field)}
              aria-label={t.sort}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="popular">{t.mostUsed}</SelectItem>
              <SelectItem value="recent">{t.newest}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {query.isLoading ? (
        <div
          className={cn(
            "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
            marketing ? "gap-5 md:gap-6" : "gap-4",
          )}
        >
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton
              key={i}
              className={cn(
                "w-full",
                // Matched to the marketing card, which leads with a fixed
                // 16:10 picture box — a 40-unit block would collapse the grid
                // to a different shape the moment the data lands.
                marketing ? "h-64 rounded-2xl" : "h-40 rounded-md",
              )}
            />
          ))}
        </div>
      ) : query.isError ? (
        isAuthExpiredError(query.error) ? null : (
          <div className="flex flex-col items-start gap-2">
            <p className="text-destructive text-sm">{t.loadFailed}</p>
            {marketing ? (
              <WbButton
                variant="ghost"
                onClick={() => void query.refetch()}
                disabled={query.isFetching}
              >
                {t.tryAgain}
              </WbButton>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void query.refetch()}
                disabled={query.isFetching}
              >
                {t.tryAgain}
              </Button>
            )}
          </div>
        )
      ) : items.length === 0 ? (
        marketing ? (
          // A paper fill, so the page's ruler backdrop doesn't show through
          // the empty box the way it would through a bare dashed outline.
          <div className="rounded-2xl border border-[color:var(--wb-rule)] bg-[color:var(--wb-paper)] px-6 py-10 text-center">
            <LayoutTemplate className="mx-auto mb-2 size-10 stroke-1 text-[color:var(--wb-sub)]" />
            <p className="font-display text-[19px] font-medium text-[color:var(--wb-ink)]">
              {t.empty}
            </p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-balance text-[color:var(--wb-sub)]">
              {emptyHint ?? t.emptyHint}
            </p>
          </div>
        ) : (
          <div className="rounded-md border">
            <ListEmptyState
              icon={LayoutTemplate}
              title={t.empty}
              hint={emptyHint ?? t.emptyHint}
              className="min-h-48"
            />
          </div>
        )
      ) : (
        <>
          <div
            className={cn(
              "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
              marketing ? "gap-5 md:gap-6" : "gap-4",
            )}
            onKeyDown={moveAmongCards}
          >
            {items.map((card) =>
              marketing ? (
                <MarketingGalleryCard
                  key={card.id}
                  card={card}
                  selectLabel={selectLabel}
                  onSelect={onSelect}
                />
              ) : (
                <TemplateGalleryCard
                  key={card.id}
                  card={card}
                  selectLabel={selectLabel}
                  onSelect={onSelect}
                />
              ),
            )}
          </div>
          {query.hasNextPage && (
            <div className="flex justify-center pt-2">
              {marketing ? (
                <WbButton
                  variant="ghost"
                  size="lg"
                  onClick={() => void query.fetchNextPage()}
                  disabled={query.isFetchingNextPage}
                >
                  {query.isFetchingNextPage ? t.loading : t.loadMore}
                </WbButton>
              ) : (
                <Button
                  variant="outline"
                  onClick={() => void query.fetchNextPage()}
                  disabled={query.isFetchingNextPage}
                >
                  {query.isFetchingNextPage ? t.loading : t.loadMore}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * The same card in the landing page's skin, for the public gallery.
 *
 * Three deliberate differences from the app card, all of them about being a
 * *gallery* rather than a list:
 *
 * 1. The whole card is the button. A grid of pictures where only a small
 *    corner control is clickable reads as a list of rows; the visible `View`
 *    pill is a `<span>` that appears on hover, not a nested button, because
 *    an interactive element inside a button is neither valid nor operable.
 * 2. The picture box is always there. A listing with no thumbnail is an
 *    ordinary case — `note`, `pdf` and `file` have no capture path at all —
 *    and letting those cards be shorter turns the grid ragged. The
 *    document-type icon fills the box instead.
 * 3. `object-contain` on a butter wash, not `object-cover`: thumbnails arrive
 *    in whatever shape their document is, and cropping a 16:9 deck to fill a
 *    box cuts the sides off the thing you are choosing.
 */
function MarketingGalleryCard({
  card,
  selectLabel,
  onSelect,
}: {
  card: TemplateCard;
  selectLabel: string;
  onSelect: (card: TemplateCard) => void;
}) {
  const { Icon, color, label } = typeMeta(card.documentType);
  const [thumbnailBroken, setThumbnailBroken] = useState(false);
  const thumbnail =
    card.thumbnailId && !thumbnailBroken ? card.thumbnailId : null;

  return (
    <button
      type="button"
      // Named, because a grid of 24 cards otherwise gives a screen-reader user
      // 24 buttons all called "View".
      aria-label={templatesMessages().gallery.cardAction(selectLabel, card.title)}
      onClick={() => onSelect(card)}
      data-gallery-card-focus=""
      className="group relative flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-[color:var(--wb-rule)] bg-[color:var(--wb-paper)] text-left outline-none transition-all duration-150 hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-[color:var(--wb-syrup)]/40 focus-visible:ring-offset-2 focus-visible:ring-offset-[color:var(--wb-bg)]"
      style={{ boxShadow: PAPER_SHADOW }}
    >
      <div
        className="relative aspect-[16/10] w-full overflow-hidden border-b border-[color:var(--wb-rule)] bg-[color:var(--wb-wash)]"
      >
        {thumbnail ? (
          <img
            src={imageUrl(thumbnail)}
            alt=""
            loading="lazy"
            // A held finger would lift the picture as a drag (iOS) instead
            // of resting on the card.
            draggable={false}
            // An id outlives the object it names — the bucket can be swept, or
            // a listing can carry an id from before capture worked. Falling
            // back to the icon beats a broken-image glyph on the card.
            onError={() => setThumbnailBroken(true)}
            className="h-full w-full object-contain"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <Icon className={`h-12 w-12 stroke-1 ${color}`} />
          </div>
        )}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-3 bottom-3 rounded-full border border-[color:var(--wb-syrup-deep)] bg-[color:var(--wb-syrup)] px-3 py-1 text-[13px] font-medium text-primary-foreground opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 pointer-coarse:opacity-100"
        >
          {selectLabel}
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-2 px-5 pt-4 pb-5">
        <h3
          className="m-0 truncate font-display text-[17px] font-semibold tracking-[-0.01em] text-[color:var(--wb-ink)]"
          style={{ fontFeatureSettings: "'ss01' on, 'ss02' on" }}
        >
          {card.title}
        </h3>
        <p className="m-0 truncate text-[12px] text-[color:var(--wb-sub)]">
          {label}
          {card.author
            ? templatesMessages().gallery.byAuthor(card.author.username)
            : ""}
          {card.useCount > 0
            ? templatesMessages().gallery.usedCount(card.useCount)
            : ""}
        </p>

        {card.description && (
          <p className="m-0 line-clamp-2 text-[13.5px] leading-[1.5] text-[color:var(--wb-sub)]">
            {card.description}
          </p>
        )}

        {(card.category || card.tags.length > 0) && (
          <div className="mt-auto flex flex-wrap gap-1.5 pt-2">
            {card.category && (
              <span
                className="rounded-full bg-[color:var(--wb-wash)] px-2.5 py-1 font-code text-[11.5px] uppercase tracking-[0.1em] text-[color:var(--wb-syrup-deep)]"
              >
                {templateCategoryLabel(card.category)}
              </span>
            )}
            {card.tags.slice(0, 3).map((tag) => (
              <span
                key={tag}
                className="rounded-full border border-[color:var(--wb-rule)] px-2.5 py-1 text-[11px] text-[color:var(--wb-sub)]"
              >
                {tag}
              </span>
            ))}
          </div>
        )}
      </div>
    </button>
  );
}

/**
 * One card, led by the picture taken when the template was published
 * (docs/design/template-gallery.md).
 *
 * The document-type icon stays as the fallback rather than being replaced:
 * `note`, `pdf` and `file` have no capture path at all, and any document
 * holding a remote image cannot be captured either, so a listing with no
 * thumbnail is an ordinary case and not a broken one.
 */
function TemplateGalleryCard({
  card,
  selectLabel,
  onSelect,
}: {
  card: TemplateCard;
  selectLabel: string;
  onSelect: (card: TemplateCard) => void;
}) {
  const { Icon, color, label } = typeMeta(card.documentType);
  const [thumbnailBroken, setThumbnailBroken] = useState(false);
  return (
    <div className="flex flex-col rounded-md border p-4">
      {card.thumbnailId && !thumbnailBroken && (
        <img
          src={imageUrl(card.thumbnailId)}
          alt=""
          loading="lazy"
          // A held finger would lift the picture as a drag (iOS) instead of
          // resting on the card.
          draggable={false}
          // An id outlives the object it names — the bucket can be swept, or a
          // listing can carry an id from before capture worked. Falling back
          // to the icon beats a broken-image glyph on the card.
          onError={() => setThumbnailBroken(true)}
          // Letterboxed, not cropped. Thumbnails arrive in whatever shape
          // their document is — a deck is 16:9, a docs or sheet capture is
          // the editor viewport — and `object-cover` in a fixed box cut the
          // sides off every slide. The box stays one size so the grid stays a
          // grid; `contain` keeps the whole picture inside it, which is the
          // point of a gallery where the picture is what you are choosing.
          className="bg-muted mb-3 aspect-[16/10] w-full rounded border object-contain"
        />
      )}
      <div className="flex items-start gap-3">
        <Icon className={`h-8 w-8 shrink-0 stroke-1 ${color}`} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{card.title}</p>
          <p className="text-muted-foreground truncate text-xs">
            {label}
            {card.author
              ? templatesMessages().gallery.byAuthor(card.author.username)
              : ""}
            {card.useCount > 0
              ? templatesMessages().gallery.usedCount(card.useCount)
              : ""}
          </p>
        </div>
      </div>

      {card.description && (
        <p className="text-muted-foreground mt-3 line-clamp-2 text-sm">
          {card.description}
        </p>
      )}

      {(card.category || card.tags.length > 0) && (
        <div className="mt-3 flex flex-wrap gap-1">
          {card.category && (
            <span className="bg-muted rounded px-2 py-0.5 text-xs">
              {templateCategoryLabel(card.category)}
            </span>
          )}
          {card.tags.slice(0, 3).map((tag) => (
            <span
              key={tag}
              className="text-muted-foreground rounded border px-2 py-0.5 text-xs"
            >
              {tag}
            </span>
          ))}
        </div>
      )}

      <div className="mt-4 flex justify-end">
        <Button
          size="sm"
          variant="outline"
          // Named, because a grid of 24 cards otherwise gives a screen-reader
          // user 24 buttons all called "Use".
          aria-label={templatesMessages().gallery.cardAction(selectLabel, card.title)}
          onClick={() => onSelect(card)}
          data-gallery-card-focus=""
        >
          {selectLabel}
        </Button>
      </div>
    </div>
  );
}
