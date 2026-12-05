-- First-run onboarding state (docs/design/onboarding.md section 4).
ALTER TABLE "User" ADD COLUMN "onboardingUseCase" TEXT;
ALTER TABLE "User" ADD COLUMN "onboardingPromptedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "onboardingChecklistDismissedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "onboardingTemplateUsedAt" TIMESTAMP(3);

-- Existing accounts already know their way around: mark the prompt answered
-- and the checklist dismissed, so only accounts created after this deploy
-- see the experience (no backfill, by design).
UPDATE "User" SET "onboardingPromptedAt" = now(), "onboardingChecklistDismissedAt" = now();
