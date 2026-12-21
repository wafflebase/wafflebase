import { useEffect, useId, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { IconCircle, IconCircleCheckFilled, IconX } from "@tabler/icons-react";

import { fetchMe } from "@/api/auth";
import type { OnboardingChecklist } from "@/api/onboarding-state";
import { useWorkspaceMembersQuery } from "@/components/comments/use-workspace-members";
import { Button } from "@/components/ui/button";
import { useSidebar } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";

import { checklistItems } from "./checklist-items";
import { onboardingMessages } from "./messages";
import { SIDEBAR_CHIP_CLASS } from "./chip-class";
import { UseCasePrompt } from "./use-case-prompt";
import { useOnboarding } from "./use-onboarding";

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
  chatEnabled = false,
}: {
  workspaceSlug: string | undefined;
  /** Whether the workspace has chat on, which adds "Send a message". */
  chatEnabled?: boolean;
}) {
  const { query, mutation } = useOnboarding();
  const state = query.data;
  const { pathname } = useLocation();
  const { refetch } = query;
  const checklistOpen = !!state && state.prompted && !state.checklistDismissed;
  const rootRef = useRef<HTMLDivElement>(null);
  // Answering swaps the prompt for the checklist, and dismissing removes the
  // card, so the control that had focus is gone either way. Move focus on
  // purpose, or it falls back to <body> and the next Tab starts over.
  const [focusChecklist, setFocusChecklist] = useState(false);
  const answered = { onSuccess: () => setFocusChecklist(true) };
  const dismiss = () => {
    // The footer outlives the card; its account row is the stable target.
    const footer = rootRef.current?.parentElement;
    mutation.mutate(
      { dismissChecklist: true },
      {
        onSuccess: () =>
          footer
            ?.querySelector<HTMLElement>('[data-sidebar="menu-button"]')
            ?.focus(),
      },
    );
  };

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
      ref={rootRef}
      data-testid="onboarding-card"
      className="rounded-lg border border-sidebar-border p-3 text-sidebar-foreground group-data-[collapsible=icon]:hidden"
    >
      {!state.prompted ? (
        <UseCasePrompt
          pending={mutation.isPending}
          onAnswer={(useCase) => mutation.mutate({ useCase }, answered)}
          onSkip={() => mutation.mutate({ skipPrompt: true }, answered)}
        />
      ) : (
        <Checklist
          workspaceSlug={workspaceSlug}
          chatEnabled={chatEnabled}
          checklist={state.checklist}
          pending={mutation.isPending}
          focusHeading={focusChecklist}
          onHeadingFocused={() => setFocusChecklist(false)}
          onDismiss={dismiss}
        />
      )}
    </div>
  );
}

function Checklist({
  workspaceSlug,
  chatEnabled,
  checklist,
  pending,
  focusHeading,
  onHeadingFocused,
  onDismiss,
}: {
  workspaceSlug: string;
  chatEnabled: boolean;
  checklist: OnboardingChecklist;
  pending: boolean;
  /** Take focus to the heading once, right after the prompt was answered. */
  focusHeading: boolean;
  onHeadingFocused: () => void;
  onDismiss: () => void;
}) {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!focusHeading) return;
    headingRef.current?.focus();
    onHeadingFocused();
  }, [focusHeading, onHeadingFocused]);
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

  const items = checklistItems(workspaceSlug, isOwner, chatEnabled);
  const done = items.filter((item) => checklist[item.key]).length;
  const allDone = done === items.length;
  const t = onboardingMessages();

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h2
          id={headingId}
          ref={headingRef}
          tabIndex={-1}
          className="text-sm font-medium outline-none"
        >
          {t.getStarted}
        </h2>
        <span className="text-xs text-sidebar-foreground/70">
          {t.progress(done, items.length)}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t.dismissChecklist}
          className="-mr-1.5 ml-auto size-6 text-sidebar-foreground/70 hover:bg-sidebar-hover pointer-coarse:size-11"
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
        aria-valuetext={t.progressDone(done, items.length)}
        className="h-1 overflow-hidden rounded-full bg-sidebar-border"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${(done / items.length) * 100}%` }}
        />
      </div>
      {allDone ? (
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm">{t.allSet}</p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={SIDEBAR_CHIP_CLASS}
            disabled={pending}
            onClick={onDismiss}
          >
            {t.dismiss}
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
                  {isDone && <span className="sr-only">{t.itemDone}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
