import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { updateOnboardingState, type OnboardingPatch } from "@/api/onboarding";
import {
  ONBOARDING_QUERY_KEY,
  fetchOnboardingState,
} from "@/api/onboarding-state";
import { userFacingError } from "@/api/http-error";

/**
 * The signed-in user's onboarding state (docs/design/onboarding.md §4).
 *
 * Ticks are derived on the server from real data, so the query refetches
 * whenever the window regains focus: a teammate who joined, or a message
 * sent from another tab, shows up without anything here knowing about it.
 */
export function useOnboarding() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ONBOARDING_QUERY_KEY,
    queryFn: fetchOnboardingState,
    retry: 1,
    refetchOnWindowFocus: true,
    staleTime: 30_000,
  });
  const mutation = useMutation({
    mutationFn: (patch: OnboardingPatch) => updateOnboardingState(patch),
    onSuccess: (state) => {
      queryClient.setQueryData(ONBOARDING_QUERY_KEY, state);
    },
    onError: (error) => {
      toast.error(userFacingError(error, "Couldn't save your choice"));
    },
  });
  return { query, mutation };
}
