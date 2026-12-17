import { accountApiMessages } from "./account.messages";
import { fetchWithAuth } from "./auth";
import { assertOk } from "./http-error";

/**
 * First-run onboarding state (docs/design/onboarding.md section 4): the read
 * side, shared by the sidebar checklist and the documents empty state.
 */
export type OnboardingUseCase = "team" | "class" | "personal" | "other";

export type OnboardingChecklist = {
  createdDocument: boolean;
  invitedTeammate: boolean;
  sentMessage: boolean;
  usedTemplate: boolean;
};

export type OnboardingState = {
  useCase: OnboardingUseCase | null;
  prompted: boolean;
  checklistDismissed: boolean;
  checklist: OnboardingChecklist;
};

export const ONBOARDING_QUERY_KEY = ["onboarding"] as const;

export async function fetchOnboardingState(): Promise<OnboardingState> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/users/me/onboarding`,
  );
  await assertOk(response, accountApiMessages().loadOnboardingFailed);
  return response.json();
}
