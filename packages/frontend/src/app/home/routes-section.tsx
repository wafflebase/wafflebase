import {
  agentsUrl,
  developersUrl,
  gettingStartedUrl,
  selfHostUrl,
} from "./docs-links";
import { SectionHead } from "./primitives/section-head";
import { homeSectionsMessages } from "./sections.messages";

type RouteId = keyof ReturnType<typeof homeSectionsMessages>["routes"]["rows"];

/** One way into the docs per audience. Plain anchors: the docs are their own site. */
const ROUTES: { id: RouteId; href: string }[] = [
  { id: "team", get href() { return gettingStartedUrl(); } },
  { id: "agent", get href() { return agentsUrl(); } },
  { id: "build", get href() { return developersUrl(); } },
  { id: "host", get href() { return selfHostUrl(); } },
];

/**
 * The page's last word before the footer: a goal, and the docs that start
 * it. A ruled two-by-two, each cell a link.
 */
export function RoutesSection() {
  const t = homeSectionsMessages().routes;
  return (
    <section
      id="start"
      aria-labelledby="routes-title"
      className="bg-[color:var(--wb-bg)] pt-4 pb-20 md:pt-8 md:pb-28 px-6 md:px-8"
    >
      <div className="max-w-[1100px] mx-auto">
        <SectionHead
          title={t.title}
          titleId="routes-title"
          sub={t.sub}
          className="mb-10 md:mb-12"
        />
        <ul className="list-none m-0 p-0 grid grid-cols-1 md:grid-cols-2 md:gap-x-10 border-b border-[color:var(--wb-rule)]">
          {ROUTES.map(({ id, href }) => {
            const row = t.rows[id];
            return (
              <li key={id} className="border-t border-[color:var(--wb-rule)]">
                <a
                  href={href}
                  className="group flex flex-col gap-3 py-6 no-underline focus-ring sm:flex-row sm:items-start sm:justify-between sm:gap-6"
                >
                  <span className="min-w-0">
                    <span
                      className="block font-display font-semibold text-[22px] leading-[1.2] tracking-[-0.01em] text-[color:var(--wb-ink)] transition-colors group-hover:text-[color:var(--wb-syrup-deep)]"
                      style={{ fontFeatureSettings: "'ss01' on, 'ss02' on" }}
                    >
                      {row.goal}
                    </span>
                    <span className="block font-body text-[14.5px] leading-[1.55] text-[color:var(--wb-sub)] mt-1.5 text-pretty">
                      {row.description}
                    </span>
                  </span>
                  <span className="shrink-0 sm:mt-1.5 font-body text-[14px] font-medium text-[color:var(--wb-syrup-deep)] whitespace-nowrap">
                    {row.link} <span aria-hidden="true">→</span>
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
