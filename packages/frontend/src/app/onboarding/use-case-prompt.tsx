import { useEffect, useId, useRef, useState, type Ref } from "react";

import { useQuery } from "@tanstack/react-query";

import {
  ONBOARDING_QUERY_KEY,
  fetchOnboardingState,
  type OnboardingUseCase,
} from "@/api/onboarding-state";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { PAGE_CHIP_CLASS, SIDEBAR_CHIP_CLASS } from "./chip-class";
import { useOnboardingMutation } from "./use-onboarding";

/** Team first: team framing is what the prompt leads with. */
const USE_CASES: Array<{ value: OnboardingUseCase; label: string }> = [
  { value: "team", label: "Team project" },
  { value: "class", label: "Class" },
  { value: "personal", label: "Personal notes" },
  { value: "other", label: "Other" },
];

/**
 * The one first-run question (docs/design/onboarding.md §4). Presentational:
 * the host owns the mutation. `surface` picks sidebar or page tokens.
 */
export function UseCasePrompt({
  pending,
  onAnswer,
  onSkip,
  surface = "sidebar",
}: {
  pending: boolean;
  onAnswer: (useCase: OnboardingUseCase) => void;
  onSkip: () => void;
  surface?: "sidebar" | "page";
}) {
  const headingId = useId();
  const sidebar = surface === "sidebar";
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
            className={sidebar ? SIDEBAR_CHIP_CLASS : PAGE_CHIP_CLASS}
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
        className={cn(
          "-ml-1.5 h-7 self-start px-1.5 text-xs font-normal pointer-coarse:min-h-11",
          sidebar
            ? "text-sidebar-foreground/70 hover:bg-sidebar-hover hover:text-sidebar-foreground"
            : "text-muted-foreground",
        )}
        disabled={pending}
        onClick={onSkip}
      >
        Skip
      </Button>
    </section>
  );
}

/**
 * The question inline on the page, for a phone. There the sidebar — and
 * the sidebar card that normally asks — is an off-canvas sheet that starts
 * closed, so a phone user would never be asked and the featured templates
 * this sits above would never use the answer.
 *
 * Hidden on a wide screen; renders nothing while loading, on error, or once the
 * user has answered or skipped on an earlier visit. After an answer in this
 * session it stays as a short confirmation that takes focus, so a keyboard
 * or screen-reader user is not dropped back at the top of the page.
 */
export function InlineUseCasePrompt() {
  // The same options as the featured row beside it, which reads the same
  // key: an endpoint that does not answer must not hold that row back.
  const query = useQuery({
    queryKey: ONBOARDING_QUERY_KEY,
    queryFn: fetchOnboardingState,
    retry: false,
    staleTime: 60_000,
  });
  const mutation = useOnboardingMutation();
  const [answered, setAnswered] = useState(false);
  const statusRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (answered) statusRef.current?.focus();
  }, [answered]);

  if (answered) {
    return <AnsweredNote ref={statusRef} />;
  }
  const state = query.data;
  if (!state || query.isError || state.prompted) return null;

  const done = { onSuccess: () => setAnswered(true) };
  return (
    // `md:hidden`: the sidebar is off-canvas below `md` (MOBILE_BREAKPOINT),
    // and above it the sidebar card already asks.
    <div
      className="rounded-lg border p-3 md:hidden"
      data-testid="inline-use-case"
    >
      <UseCasePrompt
        surface="page"
        pending={mutation.isPending}
        onAnswer={(useCase) => mutation.mutate({ useCase }, done)}
        onSkip={() => mutation.mutate({ skipPrompt: true }, done)}
      />
    </div>
  );
}

function AnsweredNote({ ref }: { ref: Ref<HTMLParagraphElement> }) {
  return (
    <p
      ref={ref}
      tabIndex={-1}
      role="status"
      className="text-sm text-muted-foreground outline-none md:hidden"
    >
      Thanks. You'll find a "Get started" list in the menu.
    </p>
  );
}
