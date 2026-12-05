import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import {
  ONBOARDING_USE_CASES,
  type OnboardingUseCase,
} from './onboarding.types';

/** The body of `PATCH /users/me/onboarding`. Every field is optional. */
export class OnboardingPatchDto {
  /** Answer the prompt (marks it prompted too). */
  @IsOptional()
  @IsIn(ONBOARDING_USE_CASES)
  useCase?: OnboardingUseCase;

  /** true = skip the prompt without answering. */
  @IsOptional()
  @IsBoolean()
  skipPrompt?: boolean;

  /** true = dismiss the checklist. */
  @IsOptional()
  @IsBoolean()
  dismissChecklist?: boolean;
}
