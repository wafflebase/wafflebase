import type { ReactNode } from "react";
import { FeatureGlyph } from "./primitives/feature-glyph";
import { SectionHead } from "./primitives/section-head";
import { homeSectionsMessages } from "./sections.messages";

type HeroFeature = {
  glyph: "sync" | "embed" | "reactive";
  href: string;
};

type SecondaryFeature = {
  id: SecondaryId;
  href: string;
};

type SecondaryId =
  keyof ReturnType<typeof homeSectionsMessages>["features"]["secondary"];

const HERO_FEATURES: HeroFeature[] = [
  {
    glyph: "sync",
    href: "/docs/collaborate/edit-together",
  },
  {
    glyph: "embed",
    href: "/docs/developers/api/",
  },
  {
    glyph: "reactive",
    href: "/docs/developers/self-hosting/",
  },
];

const SECONDARY_FEATURES: SecondaryFeature[] = [
  {
    id: "formulas",
    href: "/docs/sheets/formulas",
  },
  {
    id: "charts",
    href: "/docs/sheets/charts",
  },
  {
    id: "docs",
    href: "/docs/docs-editor/",
  },
  {
    id: "comments",
    href: "/docs/collaborate/comments",
  },
  {
    id: "themes",
    href: "/docs/slides/themes-and-layouts",
  },
  {
    id: "animations",
    href: "/docs/slides/build-a-deck",
  },
  {
    id: "notes",
    href: "/docs/notes/",
  },
  {
    id: "templates",
    href: "/docs/collaborate/templates",
  },
  {
    id: "chat",
    href: "/docs/collaborate/chat-and-documents",
  },
  {
    id: "search",
    href: "/docs/collaborate/folders#find-a-document",
  },
];

export function FeaturesSection() {
  const t = homeSectionsMessages().features;
  return (
    <section
      id="features"
      className="bg-[color:var(--wb-bg)] py-16 md:py-20 px-6 md:px-8"
    >
      <div className="max-w-[1200px] mx-auto">
        <SectionHead
          title={t.title}
          sub={t.sub}
        />

        {/* Hero features — large cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 md:gap-6 mb-10 md:mb-12">
          {HERO_FEATURES.map((feature) => (
            <FeatureCard key={feature.glyph} href={feature.href}>
              <div className="mb-4 -ml-1">
                <FeatureGlyph kind={feature.glyph} />
              </div>
              <h3 className="font-body font-semibold text-[19px] leading-[1.3] text-[color:var(--wb-ink)] m-0 mb-2">
                {t.hero[feature.glyph].title}
              </h3>
              <p className="font-body text-[14.5px] leading-[1.55] text-[color:var(--wb-sub)] m-0">
                {t.hero[feature.glyph].description}
              </p>
            </FeatureCard>
          ))}
        </div>

        {/* Secondary features — ruled list */}
        <ul className="grid grid-cols-1 md:grid-cols-2 md:gap-x-10 list-none m-0 p-0 border-b border-[color:var(--wb-rule)]">
          {SECONDARY_FEATURES.map(({ id, href }) => (
            <li key={id} className="border-t border-[color:var(--wb-rule)]">
              <a
                href={href}
                className="group flex items-baseline justify-between gap-4 py-4 no-underline"
              >
                <span className="min-w-0">
                  <span className="block font-body font-semibold text-[15px] text-[color:var(--wb-ink)] transition-colors group-hover:text-[color:var(--wb-syrup-deep)]">
                    {t.secondary[id].title}
                  </span>
                  <span className="block font-body text-[14px] leading-[1.5] text-[color:var(--wb-sub)] mt-1 text-pretty">
                    {t.secondary[id].description}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className="shrink-0 text-[color:var(--wb-sub)] transition-colors group-hover:text-[color:var(--wb-syrup-deep)]"
                >
                  →
                </span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

type FeatureCardProps = {
  href: string;
  children: ReactNode;
};

function FeatureCard({ href, children }: FeatureCardProps) {
  return (
    <a
      href={href}
      className="block bg-[color:var(--wb-paper)] border border-[color:var(--wb-rule)] rounded-xl no-underline transition-all duration-200 hover:scale-[1.005] p-6 md:p-7"
      style={{
        boxShadow:
          "0 1px 0 rgba(42,30,18,0.04), 0 12px 28px -16px rgba(42,30,18,0.18)",
      }}
    >
      {children}
    </a>
  );
}
