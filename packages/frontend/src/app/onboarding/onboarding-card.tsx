import { useEffect, useId } from "react";
import { Link, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { IconCircle, IconCircleCheckFilled, IconX } from "@tabler/icons-react";

import { fetchMe } from "@/api/auth";
import type {
  OnboardingChecklist,
  OnboardingUseCase,
} from "@/api/onboarding-state";
import { useWorkspaceMembersQuery } from "@/components/comments/use-workspace-members";
import { Button } from "@/components/ui/button";
import { useSidebar } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";

import { checklistItems } from "./checklist-items";
import { useOnboarding } from "./use-onboarding";

/** Team first: team framing is what the prompt leads with. */
const USE_CASES: Array<{ value: OnboardingUseCase; label: string }> = [
  { value: "team", label: "Team project" },
  { value: "class", label: "Class" },
  { value: "personal", label: "Personal notes" },
  { value: "other", label: "Other" },
];

/**
 * A compact chip in sidebar tokens: `outline` paints `bg-background`, which
 * stands out as a white slab on a themed sidebar.
 */
const CHIP_CLASS =
  "h-7 border border-sidebar-border px-2.5 text-xs hover:bg-sidebar-hover hover:text-sidebar-foreground";

/**
 * The sidebar's first-run card (docs/design/onboarding.md §4): one
 * use-case question, then a short get-started checklist. Not a modal and
 * not a tour — it sits above the account row until the person answers (or
 * skips) and dismisses it, and both choices are kept per user on the
 * server.
 *
 * Renders nothing while loading, on error, outside a workspace, or once
 * both are done, so a failed fetch costs the sidebar nothing.
 */
export function OnboardingCard({
  workspaceSlug,
}: {
  workspaceSlug: string | undefined;
}) {
  const { query, mutation } = useOnboarding();
  const state = query.data;
  const { pathname } = useLocation();
  const { refetch } = query;
  const checklistOpen = !!state && state.prompted && !state.checklistDismissed;

  // Ticks come from real data, and most of them happen elsewhere in the
  // app (send a message, start a document) while this card stays mounted.
  // Asking again on each page change keeps it honest without reaching into
  // other features' mutations.
  useEffect(() => {
    if (checklistOpen) void refetch();
    // Only a navigation should trigger this, not the state it fetched.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  if (!workspaceSlug || !state || query.isError) return null;
  if (state.prompted && state.checklistDismissed) return null;

  return (
    <div
      data-testid="onboarding-card"
      className="rounded-lg border border-sidebar-border p-3 text-sidebar-foreground group-data-[collapsible=icon]:hidden"
    >
      {!state.prompted ? (
        <UseCasePrompt
          pending={mutation.isPending}
          onAnswer={(useCase) => mutation.mutate({ useCase })}
          onSkip={() => mutation.mutate({ skipPrompt: true })}
        />
      ) : (
        <Checklist
          workspaceSlug={workspaceSlug}
          checklist={state.checklist}
          pending={mutation.isPending}
          onDismiss={() => mutation.mutate({ dismissChecklist: true })}
        />
      )}
    </div>
  );
}

function UseCasePrompt({
  pending,
  onAnswer,
  onSkip,
}: {
  pending: boolean;
  onAnswer: (useCase: OnboardingUseCase) => void;
  onSkip: () => void;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h2 id={headingId} className="text-sm font-medium">
        What will you use Wafflebase for?
      </h2>
      <div className="flex flex-wrap gap-1.5">
        {USE_CASES.map(({ value, label }) => (
          <Button
            key={value}
            type="button"
            variant="ghost"
            size="sm"
            className={CHIP_CLASS}
            disabled={pending}
            onClick={() => onAnswer(value)}
          >
            {label}
          </Button>
        ))}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="-ml-1.5 h-7 self-start px-1.5 text-xs font-normal text-sidebar-foreground/70 hover:bg-sidebar-hover hover:text-sidebar-foreground"
        disabled={pending}
        onClick={onSkip}
      >
        Skip
      </Button>
    </section>
  );
}

function Checklist({
  workspaceSlug,
  checklist,
  pending,
  onDismiss,
}: {
  workspaceSlug: string;
  checklist: OnboardingChecklist;
  pending: boolean;
  onDismiss: () => void;
}) {
  const headingId = useId();
  const { isMobile, setOpenMobile } = useSidebar();
  const { data: me } = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
    retry: false,
  });
  const { roles } = useWorkspaceMembersQuery(workspaceSlug);
  const isOwner = !!roles?.some(
    (m) => m.user.id === me?.id && m.role === "owner",
  );

  const items = checklistItems(workspaceSlug, isOwner);
  const done = items.filter((item) => checklist[item.key]).length;
  const allDone = done === items.length;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h2 id={headingId} className="text-sm font-medium">
          Get started
        </h2>
        <span className="text-xs text-sidebar-foreground/70">
          {done} of {items.length}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Dismiss checklist"
          className="-mr-1.5 ml-auto size-6 text-sidebar-foreground/70 hover:bg-sidebar-hover"
          disabled={pending}
          onClick={onDismiss}
        >
          <IconX className="size-3.5" />
        </Button>
      </div>
      <div
        role="progressbar"
        aria-labelledby={headingId}
        aria-valuemin={0}
        aria-valuemax={items.length}
        aria-valuenow={done}
        aria-valuetext={`${done} of ${items.length} done`}
        className="h-1 overflow-hidden rounded-full bg-sidebar-border"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${(done / items.length) * 100}%` }}
        />
      </div>
      {allDone ? (
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm">You're all set</p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={CHIP_CLASS}
            disabled={pending}
            onClick={onDismiss}
          >
            Dismiss
          </Button>
        </div>
      ) : (
        <ul className="-mx-1.5 flex flex-col">
          {items.map((item) => {
            const isDone = checklist[item.key];
            return (
              <li key={item.key}>
                <Link
                  to={item.href}
                  onClick={() => {
                    if (isMobile) setOpenMobile(false);
                  }}
                  className={cn(
                    "flex items-center gap-2 rounded-md px-1.5 py-1 text-sm outline-none hover:bg-sidebar-hover focus-visible:ring-2 focus-visible:ring-sidebar-ring pointer-coarse:min-h-11",
                    isDone && "text-sidebar-foreground/70 line-through",
                  )}
                >
                  {isDone ? (
                    <IconCircleCheckFilled
                      aria-hidden
                      className="size-4 shrink-0 text-success"
                    />
                  ) : (
                    <IconCircle
                      aria-hidden
                      className="size-4 shrink-0 text-sidebar-foreground/70"
                    />
                  )}
                  <span className="truncate">{item.label}</span>
                  {isDone && <span className="sr-only">, done</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
