import { SectionHead } from "./primitives/section-head";
import { homeSectionsMessages } from "./sections.messages";

type UseCase = {
  id: "database" | "brand" | "history";
  href: string;
};

const USE_CASES: UseCase[] = [
  {
    id: "database",
    href: "/docs/sheets/connect-a-database",
  },
  {
    id: "brand",
    href: "/docs/slides/build-a-deck",
  },
  {
    id: "history",
    href: "/docs/collaborate/version-history",
  },
];

export function UseCasesSection() {
  const t = homeSectionsMessages().useCases;
  return (
    <section className="bg-[color:var(--wb-bg)] py-16 md:py-20 px-6 md:px-8">
      <div className="max-w-[1200px] mx-auto">
        <SectionHead
          title={t.title}
          sub={t.sub}
        />

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 md:gap-6">
          {USE_CASES.map((u) => (
            <article
              key={u.id}
              className="relative flex flex-col gap-3 rounded-2xl border border-[color:var(--wb-rule)] bg-[color:var(--wb-paper)] px-6 pt-7 pb-6 transition-all duration-150 hover:-translate-y-0.5"
              style={{
                boxShadow:
                  "0 1px 0 rgba(42,30,18,0.04), 0 12px 28px -16px rgba(42,30,18,0.18)",
              }}
            >
              <h3
                className="font-display font-semibold text-[19px] leading-[1.3] tracking-[-0.015em] text-balance text-[color:var(--wb-ink)] m-0"
                style={{ fontFeatureSettings: "'ss01' on, 'ss02' on" }}
              >
                {t.items[u.id].title}
              </h3>
              <p className="text-[14.5px] leading-[1.55] text-[color:var(--wb-sub)] m-0">
                {t.items[u.id].body}
              </p>
              <a
                href={u.href}
                className="mt-auto pt-2 text-[13px] font-medium text-[color:var(--wb-syrup-deep)] no-underline underline-offset-2 hover:underline"
              >
                {t.readDocs}
              </a>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
