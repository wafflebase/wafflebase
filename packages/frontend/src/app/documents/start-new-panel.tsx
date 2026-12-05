import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { isAuthExpiredError } from "@/api/auth";
import { userFacingError } from "@/api/http-error";
import { imageUrl } from "@/api/images";
import {
  ONBOARDING_QUERY_KEY,
  fetchOnboardingState,
} from "@/api/onboarding-state";
import { createFromTemplate, type TemplateCard } from "@/api/templates";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { DocumentType } from "@/types/documents";

import { InlineUseCasePrompt } from "@/app/onboarding/use-case-prompt";

import { CREATE_ITEMS } from "./create-items";
import { getDocumentPath } from "./document-list-utils";
import { TYPE_META, typeMeta } from "./document-type-meta";
import { FEATURED_LIMIT, fetchFeaturedTemplates } from "./featured-templates";

/** The one-word names the blank row uses; the menus keep "New document" etc. */
const SHORT_LABEL: Partial<Record<DocumentType, string>> = {
  doc: "Doc",
  sheet: "Sheet",
  slides: "Slides",
  note: "Notes",
  board: "Board",
};

/**
 * "Start a new…" — the documents list's first-run starting points
 * (docs/design/onboarding.md section 3): a blank document of each type, and a
 * few public templates picked by the user's first-run use case.
 *
 * `variant="empty"` stands in for the root list's empty state; `"compact"`
 * sits above a table holding only the seeded samples, which is what a brand
 * new user actually sees. Neither uses a primary button: the toolbar's "New"
 * is the view's one primary action (DESIGN.md, One Accent Rule).
 *
 * The featured row needs a destination, so it is omitted without a
 * `workspaceId` (the workspace-less `/documents` route), and it hides itself
 * rather than showing an error when the gallery cannot be reached — the blank
 * row alone is still a complete way to start.
 */
export function StartNewPanel({
  variant,
  workspaceId,
  folderId,
  onCreate,
  onBrowseTemplates,
}: {
  variant: "empty" | "compact";
  workspaceId?: string;
  folderId?: string;
  onCreate: (payload: { title: string; type: DocumentType }) => void;
  onBrowseTemplates?: () => void;
}) {
  const compact = variant === "compact";
  return (
    <section
      aria-label="Start a new document"
      className={cn(
        "flex flex-col text-left whitespace-normal",
        compact ? "mb-4 gap-4" : "gap-6 px-2 py-6",
      )}
    >
      {!compact && (
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium">Nothing here yet</p>
          <p className="text-sm text-balance text-muted-foreground">
            {/* Templates need a workspace to copy into: the workspace-less
                /documents route offers none, so it must not mention them. */}
            {workspaceId
              ? "Start from a blank document or a template, or import a file."
              : "Start from a blank document, or import a file."}
          </p>
        </div>
      )}
      <div className="flex flex-col gap-2">
        <h2 className="text-xs font-medium text-muted-foreground">
          Start a new…
        </h2>
        <div className="grid grid-cols-5 gap-2 sm:flex sm:flex-wrap">
          {CREATE_ITEMS.map(({ type, title, label }) => {
            const { Icon, color } = TYPE_META[type];
            return (
              <button
                key={type}
                type="button"
                aria-label={label}
                onClick={() => onCreate({ title, type })}
                className="flex min-w-0 flex-col items-center gap-1.5 rounded-md border bg-background px-1 py-3 text-xs outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 sm:w-24"
              >
                <Icon className={cn("size-6 stroke-[1.5]", color)} />
                <span className="truncate">{SHORT_LABEL[type] ?? label}</span>
              </button>
            );
          })}
        </div>
      </div>
      {workspaceId && <InlineUseCasePrompt />}
      {workspaceId && (
        <FeaturedTemplates
          workspaceId={workspaceId}
          folderId={folderId}
          onBrowseTemplates={onBrowseTemplates}
        />
      )}
    </section>
  );
}

/** Row 2: a handful of public templates, one click to a copy. */
function FeaturedTemplates({
  workspaceId,
  folderId,
  onBrowseTemplates,
}: {
  workspaceId: string;
  folderId?: string;
  onBrowseTemplates?: () => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // The onboarding endpoint may not answer (an older backend, a network
  // blip); without a use case the row falls back to popular overall.
  const onboarding = useQuery({
    queryKey: ONBOARDING_QUERY_KEY,
    queryFn: fetchOnboardingState,
    retry: false,
    staleTime: 60_000,
  });
  const useCase = onboarding.isError ? null : (onboarding.data?.useCase ?? null);

  const featured = useQuery({
    queryKey: ["featured-templates", useCase],
    queryFn: () => fetchFeaturedTemplates(useCase),
    // Wait for the use case so the row is fetched once, in its final shape.
    enabled: !onboarding.isPending,
    retry: false,
    staleTime: 5 * 60_000,
  });

  // A ref, not just state: two clicks inside one render would both read the
  // stale `creatingId` and start two copies.
  const creatingRef = useRef(false);
  const [creatingId, setCreatingId] = useState<string | null>(null);

  const startFromTemplate = (card: TemplateCard) => {
    if (creatingRef.current) return;
    creatingRef.current = true;
    setCreatingId(card.id);
    createFromTemplate(card.id, workspaceId, folderId)
      .then((doc) => {
        toast.success("Document created from template");
        // The checklist's "Try a template" item reads this.
        void queryClient.invalidateQueries({ queryKey: ONBOARDING_QUERY_KEY });
        navigate(
          getDocumentPath({ id: doc.id, type: doc.type as DocumentType }),
        );
      })
      .catch((error) => {
        if (isAuthExpiredError(error)) return;
        toast.error(
          userFacingError(
            error,
            "Couldn't create a document from this template. Check your connection and try again.",
          ),
        );
      })
      .finally(() => {
        creatingRef.current = false;
        setCreatingId(null);
      });
  };

  const loading = onboarding.isPending || featured.isPending;
  const items = featured.data ?? [];
  if (!loading && (featured.isError || items.length === 0)) return null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-medium text-muted-foreground">
          Featured templates
        </h2>
        {onBrowseTemplates && (
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0 text-xs"
            onClick={onBrowseTemplates}
          >
            See all templates
          </Button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {loading
          ? Array.from({ length: 4 }, (_, i) => (
              <Skeleton
                key={i}
                data-testid="featured-template-skeleton"
                className="aspect-[16/13] w-full"
              />
            ))
          : items
              .slice(0, FEATURED_LIMIT)
              .map((card) => (
                <FeaturedCard
                  key={card.id}
                  card={card}
                  busy={creatingId === card.id}
                  disabled={creatingId !== null}
                  onSelect={startFromTemplate}
                />
              ))}
      </div>
    </div>
  );
}

function FeaturedCard({
  card,
  busy,
  disabled,
  onSelect,
}: {
  card: TemplateCard;
  busy: boolean;
  disabled: boolean;
  onSelect: (card: TemplateCard) => void;
}) {
  const { Icon, color } = typeMeta(card.documentType);
  const [thumbnailBroken, setThumbnailBroken] = useState(false);
  const thumbnail =
    card.thumbnailId && !thumbnailBroken ? card.thumbnailId : null;

  return (
    <button
      type="button"
      aria-label={`Use template ${card.title}`}
      aria-busy={busy || undefined}
      disabled={disabled}
      onClick={() => onSelect(card)}
      className="flex min-w-0 flex-col overflow-hidden rounded-md border bg-background text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-60"
    >
      <div className="flex aspect-[16/10] w-full items-center justify-center border-b bg-muted">
        {thumbnail ? (
          <img
            src={imageUrl(thumbnail)}
            alt=""
            loading="lazy"
            // Same fallback as the gallery card: a swept thumbnail id shows
            // the type icon rather than a broken-image glyph.
            onError={() => setThumbnailBroken(true)}
            className="h-full w-full object-contain"
          />
        ) : (
          <Icon className={cn("size-8 stroke-1", color)} />
        )}
      </div>
      <div className="flex min-w-0 items-center gap-1.5 px-2 py-1.5">
        <Icon className={cn("size-3.5 shrink-0", color)} aria-hidden="true" />
        <span className="truncate text-xs font-medium">
          {busy ? "Creating…" : card.title}
        </span>
      </div>
    </button>
  );
}
