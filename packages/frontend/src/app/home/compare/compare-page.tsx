import { useEffect } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowRight, Check } from "lucide-react";
import { setPageTitle } from "@/lib/page-title";
import { MarketingPage } from "../marketing-page";
import NotFoundPage from "../not-found-page";
import CompareIndexPage from "./compare-index-page";
import { WbButton } from "../primitives/wb-button";
import { DOCUMENTATION_URL } from "../site-pages";
import { compareMessages } from "./compare.messages";
import {
  COMPARISONS,
  WAFFLEBASE_VERDICTS,
  type RowId,
} from "./compare-data";
import { CompareHeader, CompareHeading, VerdictCell } from "./compare-parts";
import {
  COMPARE_INDEX,
  COMPETITORS,
  competitorHref,
  type CompetitorSlug,
} from "./pages";

const GITHUB_ISSUES_URL = "https://github.com/wafflebase/wafflebase/issues";
const SELF_HOST_URL = `${DOCUMENTATION_URL}developers/self-hosting/`;

/**
 * `/compare` and `/compare/:slug`. Both share one lazy route, so the index,
 * the comparisons and their parts load as one chunk (the frontend
 * chunk-count gate in harness.config.json). An unknown slug is the site's
 * ordinary 404.
 */
export default function ComparePage() {
  const { slug } = useParams();
  if (slug === undefined) return <CompareIndexPage />;
  const competitor = COMPETITORS.find((c) => c.slug === slug);
  if (!competitor) return <NotFoundPage />;
  return <Comparison slug={competitor.slug} name={competitor.name} />;
}

function Comparison({ slug, name }: { slug: CompetitorSlug; name: string }) {
  const t = compareMessages();
  const page = t.pages[slug];
  const them = page.them as Partial<Record<RowId, string>>;
  const data = COMPARISONS[slug];

  useEffect(() => {
    setPageTitle(compareMessages().browserTitle(name));
  }, [name]);

  return (
    <MarketingPage>
      <CompareHeader title={t.pageTitle(name)} sub={page.sub} />

      {/* Who should pick which, first: the reader came with a decision. */}
      <section className="mx-auto max-w-[1040px] px-6 pb-16 md:px-8 md:pb-20">
        <div className="grid gap-4 md:grid-cols-2 md:gap-5">
          <PickPanel title={t.pickWafflebase} points={page.pickWafflebase} ours />
          <PickPanel title={t.pickThem(name)} points={page.pickThem} />
        </div>
      </section>

      <section
        aria-labelledby="compare-table"
        className="mx-auto max-w-[1040px] px-6 pb-16 md:px-8 md:pb-20"
      >
        <CompareHeading id="compare-table">{t.tableTitle}</CompareHeading>
        <ComparisonTable slug={slug} name={name} them={them} />
      </section>

      <section
        aria-labelledby="compare-cta"
        className="mx-auto max-w-[1040px] px-6 pb-16 md:px-8 md:pb-20"
      >
        <div className="rounded-2xl border border-[color:var(--wb-rule)] bg-[color:var(--wb-paper)] px-6 py-10 text-center md:px-10 md:py-12">
          <h2
            id="compare-cta"
            className="m-0 font-display text-[clamp(24px,2.6vw,32px)] font-semibold leading-[1.15] tracking-[-0.01em] text-[color:var(--wb-ink)]"
          >
            {t.ctaTitle}
          </h2>
          <p className="mx-auto mt-3 mb-7 max-w-[52ch] text-[16px] leading-[1.55] text-pretty text-[color:var(--wb-sub)]">
            {t.ctaSub}
          </p>
          <div className="flex flex-col items-center justify-center gap-3 sm:flex-row">
            <WbButton asChild size="lg" className="w-full max-w-[320px] sm:w-auto">
              <Link to="/login">{t.start}</Link>
            </WbButton>
            <WbButton
              asChild
              variant="ghost"
              size="lg"
              className="w-full max-w-[320px] sm:w-auto"
            >
              <a href={SELF_HOST_URL}>{t.selfHost}</a>
            </WbButton>
          </div>
        </div>
      </section>

      <section
        aria-labelledby="compare-more"
        className="mx-auto grid max-w-[1040px] gap-10 px-6 pb-20 md:grid-cols-[1fr_2fr] md:gap-12 md:px-8 md:pb-24"
      >
        <nav aria-labelledby="compare-more">
          <h2
            id="compare-more"
            className="m-0 mb-3 text-[15px] font-semibold text-[color:var(--wb-ink)]"
          >
            {t.otherComparisons}
          </h2>
          <ul className="m-0 list-none space-y-2 p-0">
            {COMPETITORS.filter((c) => c.slug !== slug).map((c) => (
              <li key={c.slug}>
                <Link
                  to={competitorHref(c.slug)}
                  className="text-[14px] text-[color:var(--wb-sub)] underline decoration-[color:var(--wb-rule)] underline-offset-4 transition-colors hover:text-[color:var(--wb-ink)] hover:decoration-[color:var(--wb-syrup)] rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--wb-syrup)]/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[color:var(--wb-bg)]"
                >
                  {t.index.read(c.name)}
                </Link>
              </li>
            ))}
            <li>
              <Link
                to={COMPARE_INDEX.href}
                className="text-[14px] text-[color:var(--wb-sub)] underline decoration-[color:var(--wb-rule)] underline-offset-4 transition-colors hover:text-[color:var(--wb-ink)] hover:decoration-[color:var(--wb-syrup)] rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--wb-syrup)]/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[color:var(--wb-bg)]"
              >
                {t.allComparisons}
              </Link>
            </li>
          </ul>
        </nav>

        <div>
          <h2 className="m-0 mb-3 text-[15px] font-semibold text-[color:var(--wb-ink)]">
            {t.sourcesTitle}
          </h2>
          <p className="m-0 mb-4 max-w-[68ch] text-[14px] leading-[1.55] text-[color:var(--wb-sub)]">
            {t.sourcesNote}{" "}
            <a
              href={GITHUB_ISSUES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[color:var(--wb-ink)] underline decoration-[color:var(--wb-syrup)] underline-offset-4 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--wb-syrup)]/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[color:var(--wb-bg)]"
            >
              {t.reportIssue}
            </a>
          </p>
          <ol className="m-0 list-decimal space-y-1.5 pl-5 text-[13px] leading-[1.5] text-[color:var(--wb-sub)] marker:text-[color:var(--wb-sub)]">
            {data.sources.map((source) => (
              <li key={source.url}>
                <a
                  href={source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-words text-[color:var(--wb-sub)] underline decoration-[color:var(--wb-rule)] underline-offset-4 transition-colors hover:text-[color:var(--wb-ink)] hover:decoration-[color:var(--wb-syrup)] rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--wb-syrup)]/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[color:var(--wb-bg)]"
                >
                  {source.label}
                </a>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </MarketingPage>
  );
}

function PickPanel({
  title,
  points,
  ours = false,
}: {
  title: string;
  points: readonly string[];
  ours?: boolean;
}) {
  return (
    <div
      className="rounded-2xl border px-6 py-7 md:px-8 md:py-8"
      style={
        ours
          ? {
              borderColor:
                "color-mix(in srgb, var(--wb-syrup) 40%, var(--wb-rule))",
              background:
                "color-mix(in srgb, var(--wb-butter) 14%, var(--wb-paper))",
              boxShadow:
                "0 1px 0 rgba(42,30,18,0.04), 0 12px 28px -16px rgba(42,30,18,0.18)",
            }
          : {
              borderColor: "var(--wb-rule)",
              background: "var(--wb-paper)",
            }
      }
    >
      <h2
        className="m-0 mb-5 font-display text-[22px] font-semibold leading-[1.2] text-[color:var(--wb-ink)]"
        style={{ fontFeatureSettings: "'ss01' on, 'ss02' on" }}
      >
        {title}
      </h2>
      <ul className="m-0 list-none space-y-3.5 p-0">
        {points.map((point) => (
          <li
            key={point}
            className="flex gap-3 text-[15px] leading-[1.55] text-[color:var(--wb-ink)]"
          >
            {ours ? (
              <Check
                aria-hidden="true"
                strokeWidth={2.5}
                className="mt-[3px] size-4 shrink-0 text-[color:var(--wb-syrup-deep)]"
              />
            ) : (
              <ArrowRight
                aria-hidden="true"
                strokeWidth={2.25}
                className="mt-[3px] size-4 shrink-0 text-[color:var(--wb-sub)]"
              />
            )}
            <span className="text-pretty">{point}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * One semantic table at every width. From `md` up it is a three-column
 * ledger; below, each row restacks as a block (feature, then one labeled
 * answer per product), so a 393px phone never scrolls sideways. The inline
 * product labels are the phone's column headers and hide where the real
 * header row shows.
 */
function ComparisonTable({
  slug,
  name,
  them,
}: {
  slug: CompetitorSlug;
  name: string;
  them: Partial<Record<RowId, string>>;
}) {
  const t = compareMessages();
  const data = COMPARISONS[slug];
  const cell =
    "align-top max-md:block md:border-t md:border-[color:var(--wb-rule)] md:px-5 md:py-4";
  return (
    <div
      className="overflow-hidden rounded-2xl border border-[color:var(--wb-rule)] bg-[color:var(--wb-paper)]"
      style={{
        boxShadow:
          "0 1px 0 rgba(42,30,18,0.04), 0 12px 28px -16px rgba(42,30,18,0.18)",
      }}
    >
      {/* Below md the table restacks with display:block, which drops its
          implicit table semantics in Chrome and Safari; the explicit roles
          keep the row and column headers for screen readers. */}
      <table
        role="table"
        className="w-full border-separate border-spacing-0 text-left max-md:block"
      >
        <colgroup>
          <col className="md:w-[28%]" />
          <col className="md:w-[36%]" />
          <col className="md:w-[36%]" />
        </colgroup>
        <thead role="rowgroup" className="max-md:hidden">
          <tr
            role="row"
            className="text-[14px]"
            style={{
              background:
                "color-mix(in srgb, var(--wb-rule) 30%, var(--wb-paper))",
            }}
          >
            <th role="columnheader" scope="col" className="px-5 py-3.5 font-semibold text-[color:var(--wb-sub)]">
              {t.feature}
            </th>
            <th role="columnheader" scope="col" className="px-5 py-3.5 font-semibold text-[color:var(--wb-ink)]">
              Wafflebase
            </th>
            <th role="columnheader" scope="col" className="px-5 py-3.5 font-semibold text-[color:var(--wb-ink)]">
              {name}
            </th>
          </tr>
        </thead>
        {data.groups.map((group) => (
          <tbody key={group.id} role="rowgroup" className="max-md:block">
            <tr role="row" className="max-md:block">
              <th
                role="columnheader"
                scope="colgroup"
                colSpan={3}
                className="border-t border-[color:var(--wb-rule)] px-5 pt-6 pb-2 font-display text-[17px] font-semibold text-[color:var(--wb-ink)] max-md:block max-md:pt-5 first-of-type:max-md:border-t-0"
                style={{ fontFeatureSettings: "'ss01' on, 'ss02' on" }}
              >
                {t.groups[group.id]}
              </th>
            </tr>
            {group.rows.map((row) => (
              <tr
                key={row.id}
                role="row"
                className="max-md:mx-5 max-md:block max-md:border-t max-md:border-[color:var(--wb-rule)] max-md:py-4"
              >
                <th
                  role="rowheader"
                  scope="row"
                  className={`${cell} text-[15px] font-medium text-[color:var(--wb-ink)] max-md:mb-3`}
                >
                  {t.rows[row.id]}
                </th>
                <td role="cell" className={`${cell} max-md:mb-3`}>
                  <VerdictCell
                    label="Wafflebase"
                    verdict={WAFFLEBASE_VERDICTS[row.id]}
                    note={t.wafflebase[row.id]}
                  />
                </td>
                <td role="cell" className={cell}>
                  <VerdictCell
                    ours={false}
                    label={name}
                    verdict={row.them}
                    note={them[row.id] ?? ""}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}
