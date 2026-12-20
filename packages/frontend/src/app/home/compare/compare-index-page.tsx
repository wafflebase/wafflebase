import { useEffect } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { setPageTitle } from "@/lib/page-title";
import { MarketingPage } from "../marketing-page";
import { compareMessages } from "./compare.messages";
import { CompareHeader } from "./compare-parts";
import { COMPETITORS, competitorHref } from "./pages";

/**
 * `/compare/`: the list of comparison pages, as ruled ledger rows rather
 * than a card grid. Each row carries the page's own framing sentence, so
 * the reader can pick the comparison that matches the decision in front
 * of them.
 */
export default function CompareIndexPage() {
  const t = compareMessages();

  useEffect(() => {
    setPageTitle(compareMessages().index.browserTitle);
  }, []);

  return (
    <MarketingPage>
      <CompareHeader title={t.index.title} sub={t.index.sub} />
      <div className="mx-auto max-w-[1040px] px-6 pb-20 md:px-8 md:pb-28">
        <ul className="m-0 list-none border-b border-[color:var(--wb-rule)] p-0">
          {COMPETITORS.map((c) => (
            <li key={c.slug} className="border-t border-[color:var(--wb-rule)]">
              <Link
                to={competitorHref(c.slug)}
                className="group grid gap-2 py-7 no-underline outline-none md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)_auto] md:items-baseline md:gap-10 md:py-9 focus-visible:rounded-lg focus-visible:ring-2 focus-visible:ring-[color:var(--wb-syrup)]/40 focus-visible:ring-offset-4 focus-visible:ring-offset-[color:var(--wb-bg)]"
              >
                <span
                  className="font-display text-[clamp(22px,2.4vw,28px)] font-semibold leading-[1.2] text-[color:var(--wb-ink)] transition-colors group-hover:text-[color:var(--wb-syrup-deep)]"
                  style={{ fontFeatureSettings: "'ss01' on, 'ss02' on" }}
                >
                  {t.index.read(c.name)}
                </span>
                <span className="text-[15px] leading-[1.55] text-pretty text-[color:var(--wb-sub)]">
                  {t.pages[c.slug].sub}
                </span>
                <ArrowRight
                  aria-hidden="true"
                  className="hidden size-5 text-[color:var(--wb-sub)] transition-transform duration-200 ease-out group-hover:translate-x-1 group-hover:text-[color:var(--wb-syrup-deep)] md:block"
                />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </MarketingPage>
  );
}
