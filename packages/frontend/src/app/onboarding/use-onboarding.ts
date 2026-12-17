import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { updateOnboardingState, type OnboardingPatch } from "@/api/onboarding";
import {
  ONBOARDING_QUERY_KEY,
  fetchOnboardingState,
} from "@/api/onboarding-state";
import { userFacingError } from "@/api/http-error";
import { onboardingMessages } from "./messages";

/**
 * The signed-in user's onboarding state (docs/design/onboarding.md §4).
 *
 * Ticks are derived on the server from real data, so the query refetches
 * whenever the window regains focus: a teammate who joined, or a message
 * sent from another tab, shows up without anything here knowing about it.
 */
export function useOnboarding() {
  const query = useQuery({
    queryKey: ONBOARDING_QUERY_KEY,
    queryFn: fetchOnboardingState,
    retry: 1,
    refetchOnWindowFocus: true,
    staleTime: 30_000,
  });
  return { query, mutation: useOnboardingMutation() };
}

/**
 * Saves an answer, skip or dismissal and writes the returned state into the
 * shared query, for hosts that read the state with their own query options.
 */
export function useOnboardingMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: OnboardingPatch) => updateOnboardingState(patch),
    onSuccess: (state) => {
      queryClient.setQueryData(ONBOARDING_QUERY_KEY, state);
    },
    onError: (error) => {
      toast.error(userFacingError(error, onboardingMessages().saveFailed));
    },
  });
}
