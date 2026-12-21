import { Star } from "lucide-react";
import { AppsSection } from "./apps-section";
import { SELF_HOST_DEPLOY_URL } from "./docs-links";
import { SectionHead } from "./primitives/section-head";
import { WbButton } from "./primitives/wb-button";
import { homeSectionsMessages } from "./sections.messages";

const GITHUB_URL = "https://github.com/wafflebase/wafflebase";

type FactId = keyof ReturnType<typeof homeSectionsMessages>["own"]["facts"];

/**
 * Only figures that are true of the code today. No star or user counts:
 * they go stale, and none is a fact this page can keep honest.
 */
const FACTS: { id: FactId; value: string }[] = [
  { id: "functions", value: "440+" },
  { id: "editors", value: "6" },
  { id: "agentTools", value: "45+" },
  { id: "themes", value: "23" },
];

/**
 * Open source, self-hosting and the apps in one place: the ways a team
 * keeps the suite on its own terms. The facts ledger lives here, not under
 * the hero, where a row of figures would read as a stat strip.
 */
export function OwnSection() {
  const t = homeSectionsMessages().own;
  return (
    <section
      id="own"
      aria-labelledby="own-title"
      className="bg-[color:var(--wb-bg)] py-16 md:py-24 px-6 md:px-8"
    >
      <div className="max-w-[1200px] mx-auto">
        <div
          className="rounded-3xl border border-[color:var(--wb-rule)] bg-[color:var(--wb-paper)] grid items-center gap-10 md:gap-14 px-7 py-10 md:px-14 md:py-14 md:grid-cols-[1.25fr_1fr]"
          style={{
            boxShadow:
              "0 1px 0 rgba(42,30,18,0.04), 0 30px 60px -32px rgba(42,30,18,0.18)",
          }}
        >
          <div>
            <SectionHead
              align="left"
              className="mb-8 md:mb-8"
              title={t.title}
              titleId="own-title"
              sub={t.sub}
            />
            {/* One column of equal pills on a phone, as in the hero. */}
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              <WbButton
                asChild
                variant="primary"
                size="lg"
                className="w-full max-w-[320px] sm:w-auto"
              >
                <a href={SELF_HOST_DEPLOY_URL}>{t.selfHost}</a>
              </WbButton>
              <WbButton
                asChild
                variant="ghost"
                size="lg"
                className="w-full max-w-[320px] sm:w-auto"
              >
                <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">
                  <Star className="size-4" aria-hidden="true" /> {t.star}
                </a>
              </WbButton>
              <a
                href={`${GITHUB_URL}?tab=readme-ov-file#contributing`}
                target="_blank"
                rel="noopener noreferrer"
                className="py-2 sm:px-2 text-[14px] font-medium text-[color:var(--wb-sub)] no-underline underline-offset-2 hover:text-[color:var(--wb-ink)] hover:underline transition-colors"
              >
                {t.contribute}
              </a>
            </div>
          </div>

          {/* A two-by-two ledger of figures, ruled like the rest of the page,
              and the license under it: a fact, not a figure. */}
          <div>
            <dl
              aria-label={t.factsLabel}
              className="grid grid-cols-2 m-0 border-t border-l border-[color:var(--wb-rule)]"
            >
              {FACTS.map(({ id, value }) => (
                <div
                  key={id}
                  className="border-r border-b border-[color:var(--wb-rule)] px-4 py-5 md:px-6 md:py-6 flex flex-col-reverse justify-end gap-1.5"
                >
                  <dt className="font-body text-[13.5px] leading-[1.4] text-[color:var(--wb-sub)] text-pretty">
                    {t.facts[id]}
                  </dt>
                  <dd
                    className="m-0 font-display font-semibold leading-none tracking-[-0.02em] text-[color:var(--wb-ink)] text-[clamp(22px,2.4vw,34px)] whitespace-nowrap tabular-nums"
                    style={{ fontFeatureSettings: "'ss01' on, 'ss02' on" }}
                  >
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mt-4 mb-0 font-body text-[13.5px] leading-[1.4] text-[color:var(--wb-sub)]">
              {t.license}
            </p>
          </div>
        </div>

        <AppsSection />
      </div>
    </section>
  );
}
