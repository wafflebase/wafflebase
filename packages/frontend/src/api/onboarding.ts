import { accountApiMessages } from "./account.messages";
import { fetchWithAuth } from "./auth";
import { assertOk } from "./http-error";
import type { OnboardingState, OnboardingUseCase } from "./onboarding-state";

/**
 * The write side of first-run onboarding (docs/design/onboarding.md
 * section 4). The read side lives in `onboarding-state.ts`, shared with the
 * documents empty state.
 */
export type OnboardingPatch = {
  /** Answer the use-case prompt. */
  useCase?: OnboardingUseCase;
  /** Skip the prompt without answering. */
  skipPrompt?: boolean;
  /** Dismiss the get-started checklist. */
  dismissChecklist?: boolean;
};

/** PATCH the signed-in user's onboarding state; answers the new state. */
export async function updateOnboardingState(
  patch: OnboardingPatch,
): Promise<OnboardingState> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/users/me/onboarding`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    },
  );
  await assertOk(response, accountApiMessages().saveChoiceFailed);
  return response.json();
}
