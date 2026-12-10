/**
 * First-run onboarding state (docs/design/onboarding.md §4): the use-case
 * prompt and the get-started checklist, both per user.
 */
export const ONBOARDING_USE_CASES = [
  'team',
  'class',
  'personal',
  'other',
] as const;

export type OnboardingUseCase = (typeof ONBOARDING_USE_CASES)[number];

/** Each item is read from real data, not ticked by hand. */
export interface OnboardingChecklistDto {
  /** A Document with authorID = me exists (live or trashed). */
  createdDocument: boolean;
  /** A WorkspaceInvite created by me, or another person in a workspace I own. */
  invitedTeammate: boolean;
  /** A ChatMessage with authorId = me exists. */
  sentMessage: boolean;
  /** `User.onboardingTemplateUsedAt` is set. */
  usedTemplate: boolean;
}

export interface OnboardingStateDto {
  useCase: OnboardingUseCase | null;
  /** True once the prompt was answered or skipped. */
  prompted: boolean;
  checklistDismissed: boolean;
  checklist: OnboardingChecklistDto;
}
