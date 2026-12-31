import { browseTemplates, type TemplateCard } from "@/api/templates";
import type { OnboardingUseCase } from "@/api/onboarding-state";
import { defaultTemplateLocale } from "@/app/templates/default-template-locale";

/** At most this many cards in the "Featured templates" row. */
export const FEATURED_LIMIT = 6;

/**
 * Below this many category matches the row looks sparse, so it falls back to
 * the popular templates overall (docs/design/onboarding.md section 3).
 */
const FEATURED_MIN = 4;

/**
 * The gallery category a first-run use case leans towards. `other` and an
 * unanswered prompt get no category: popular overall is the safer guess.
 */
export function featuredCategory(
  useCase: OnboardingUseCase | null | undefined,
): string | undefined {
  switch (useCase) {
    case "team":
      return "work";
    case "class":
      return "education";
    case "personal":
      return "personal";
    default:
      return undefined;
  }
}

/**
 * The public templates featured in the documents empty state: the most
 * popular in the use case's category, or overall when the category is thin.
 * Filtered by language as the gallery is by default (`defaultTemplateLocale`).
 */
export async function fetchFeaturedTemplates(
  useCase: OnboardingUseCase | null | undefined,
): Promise<TemplateCard[]> {
  const category = featuredCategory(useCase);
  const locale = defaultTemplateLocale();
  const page = await browseTemplates({
    scope: "public",
    category,
    locale,
    sort: "popular",
    limit: FEATURED_LIMIT,
  });
  if (category && page.items.length < FEATURED_MIN) {
    const overall = await browseTemplates({
      scope: "public",
      locale,
      sort: "popular",
      limit: FEATURED_LIMIT,
    });
    return overall.items.slice(0, FEATURED_LIMIT);
  }
  return page.items.slice(0, FEATURED_LIMIT);
}
