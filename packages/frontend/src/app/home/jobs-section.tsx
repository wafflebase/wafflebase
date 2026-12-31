import { Link } from "react-router-dom";
import { docsUrl } from "./site-pages";
import { SectionHead } from "./primitives/section-head";
import { homeSectionsMessages } from "./sections.messages";

type JobId = keyof ReturnType<typeof homeSectionsMessages>["jobs"]["rows"];

/**
 * Each job, the docs page that starts it, and the products it stands in for.
 * Product names stay out of the message tables: they read the same in
 * every language.
 */
const JOBS: { id: JobId; href: string; replaces: string }[] = [
  { id: "model", get href() { return docsUrl("sheets/"); }, replaces: "Excel, Google Sheets" },
  { id: "write", get href() { return docsUrl("docs-editor/"); }, replaces: "Word, Google Docs" },
  {
    id: "present",
    get href() { return docsUrl("slides/"); },
    replaces: "PowerPoint, Google Slides",
  },
  { id: "collect", get href() { return docsUrl("forms/"); }, replaces: "Google Forms, Typeform" },
  {
    id: "discuss",
    get href() { return docsUrl("collaborate/chat-and-documents"); },
    replaces: "Slack",
  },
  { id: "sketch", get href() { return docsUrl("board/"); }, replaces: "Miro" },
];

/**
 * The suite as a ledger of jobs rather than a list of apps: the verb in the
 * margin, what does it, and what it stands in for. Keeps the `features` id
 * the nav and footer link to.
 */
export function JobsSection() {
  const t = homeSectionsMessages().jobs;
  return (
    <section
      id="features"
      aria-labelledby="jobs-title"
      className="bg-[color:var(--wb-bg)] py-16 md:py-20 px-6 md:px-8 scroll-mt-6 md:scroll-mt-0"
    >
      <div className="max-w-[1100px] mx-auto">
        <SectionHead title={t.title} titleId="jobs-title" sub={t.sub} />

        <ul
          aria-label={t.listLabel}
          className="list-none m-0 p-0 border-b border-[color:var(--wb-rule)]"
        >
          {JOBS.map(({ id, href, replaces }) => {
            const row = t.rows[id];
            return (
              <li key={id} className="border-t border-[color:var(--wb-rule)]">
                <a
                  href={href}
                  className="group grid grid-cols-1 gap-x-8 gap-y-2 py-6 md:py-7 no-underline focus-ring md:grid-cols-[160px_minmax(0,1fr)_200px_20px] md:items-baseline"
                >
                  <h3
                    className="m-0 font-display font-semibold text-[26px] md:text-[28px] leading-[1.1] tracking-[-0.015em] text-[color:var(--wb-ink)] transition-colors group-hover:text-[color:var(--wb-syrup-deep)]"
                    style={{ fontFeatureSettings: "'ss01' on, 'ss02' on" }}
                  >
                    {row.verb}
                  </h3>
                  <span className="min-w-0">
                    <span className="block font-body font-semibold text-[15px] text-[color:var(--wb-ink)]">
                      {row.editor}
                    </span>
                    <span className="block font-body text-[14.5px] leading-[1.55] text-[color:var(--wb-sub)] mt-1 max-w-[62ch] text-pretty">
                      {row.description}
                    </span>
                  </span>
                  <span className="font-body text-[13.5px] leading-[1.5] text-[color:var(--wb-sub)]">
                    <span className="md:block">{t.replacesLabel}</span>
                    <span className="md:hidden">: </span>
                    <span className="text-[color:var(--wb-ink)] md:block md:mt-0.5">
                      {replaces}
                    </span>
                  </span>
                  <span
                    aria-hidden="true"
                    className="hidden md:block text-[color:var(--wb-sub)] transition-colors group-hover:text-[color:var(--wb-syrup-deep)]"
                  >
                    →
                  </span>
                </a>
              </li>
            );
          })}
        </ul>

        <p className="mt-8 mb-0 text-center">
          <Link
            to="/templates"
            className="text-[14px] font-medium text-[color:var(--wb-syrup-deep)] no-underline underline-offset-2 hover:underline"
          >
            {t.templates}
          </Link>
        </p>
      </div>
    </section>
  );
}
