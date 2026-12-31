import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { LOCALES, LOCALE_NAMES, getLocale, type Locale } from "@wafflebase/core/i18n";
import { applyLocaleChoice } from "@/lib/i18n/account-locale";
import { offerDesktopDownload } from "./desktop-download";
import { scrollToHashTarget } from "./hash-scroll";
import { chatGuideUrl, cliUrl, restApiUrl } from "./docs-links";
import { SITE_PAGES, docsUrl } from "./site-pages";
import { WaffleLogo } from "@/components/waffle-logo";
import { homeMessages } from "./messages";
import { compareMessages } from "./compare/compare.messages";
import {
  COMPARE_INDEX,
  COMPETITORS,
  competitorHref,
} from "./compare/pages";

const GITHUB_URL = "https://github.com/wafflebase/wafflebase";

const columns = [
  {
    id: "product",
    links: [
      // `route: true` renders a router `Link`. This footer also mounts on
      // `/templates` and `/t/:id`, where a bare `#features` fragment points at
      // nothing on the page — and the router carries a `basename`, so a plain
      // `<a href="/#features">` would miss it. Everything else here is a real
      // anchor: the docs are a separate VitePress site and the rest is GitHub.
      { id: "features", href: "/#features", route: true },
      // Hidden inside the app shells, like the section it points at.
      { id: "apps", href: "/#apps", route: true, web: true },
      { id: "chat", get href() { return chatGuideUrl(); } },
      { id: "documentation", get href() { return docsUrl(); } },
      { id: "REST API", get href() { return restApiUrl(); } },
      { id: "CLI", get href() { return cliUrl(); } },
    ],
  },
  {
    id: "community",
    links: [
      { id: "GitHub", href: GITHUB_URL, external: true },
      { id: "issues", href: `${GITHUB_URL}/issues`, external: true },
      { id: "Discord", href: "https://discord.gg/m8cfeyPcGr", external: true },
    ],
  },
  {
    id: "project",
    links: [
      {
        id: "license",
        href: `${GITHUB_URL}/blob/main/LICENSE`,
        external: true,
      },
      {
        id: "changelog",
        href: `${GITHUB_URL}/releases`,
        external: true,
      },
      {
        id: "contributing",
        href: `${GITHUB_URL}?tab=readme-ov-file#contributing`,
        external: true,
      },
    ],
  },
] as const;

export function Footer() {
  // No "Apps" entry until a release carries the desktop app, or inside a shell.
  const desktop = !offerDesktopDownload();
  const t = homeMessages();
  // Product names (REST API, CLI, GitHub, Discord) are their own labels.
  const linkLabel = (id: string) => t.footer.links[id] ?? id;
  return (
    <footer
      className="bg-[color:var(--wb-bg)] border-t border-[color:var(--wb-rule)] px-6 md:px-8 pt-14 pb-8"
    >
      <div className="max-w-[1200px] mx-auto">
        <div className="grid gap-10 md:gap-12 md:grid-cols-[1.4fr_3fr] mb-10">
          {/* Brand */}
          <div className="flex flex-col gap-3">
            <a
              href="/"
              className="wordmark inline-flex items-center gap-2.5 text-[19px] text-[color:var(--wb-ink)] no-underline"
            >
              <WaffleLogo size={28} />
              Wafflebase
            </a>
            <p className="text-[14px] leading-[1.55] text-[color:var(--wb-sub)] max-w-[280px] m-0">
              {t.footer.tagline}
            </p>
          </div>

          {/* Columns */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-8">
            {columns.map((col) => (
              <div key={col.id}>
                <h4 className="font-code text-[11.5px] uppercase tracking-[0.14em] text-[color:var(--wb-syrup-deep)] m-0 mb-3">
                  {t.footer.columns[col.id]}
                </h4>
                <ul className="space-y-2 list-none p-0 m-0">
                  {col.links
                    .filter((link) => !(desktop && "web" in link && link.web))
                    .map((link) => (
                    <li key={link.id}>
                      {"route" in link && link.route ? (
                        <Link
                          to={link.href}
                          // See `hash-scroll.ts`: `Link` alone does not scroll
                          // when the hash is already the current one.
                          onClick={() =>
                            scrollToHashTarget(link.href.split("#")[1])
                          }
                          className="text-[14px] text-[color:var(--wb-sub)] no-underline hover:text-[color:var(--wb-ink)] transition-colors rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--wb-syrup)]/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[color:var(--wb-bg)]"
                        >
                          {linkLabel(link.id)}
                        </Link>
                      ) : (
                        <a
                          href={link.href}
                          {...("external" in link && link.external
                            ? { target: "_blank", rel: "noopener noreferrer" }
                            : {})}
                          className="text-[14px] text-[color:var(--wb-sub)] no-underline hover:text-[color:var(--wb-ink)] transition-colors rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--wb-syrup)]/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[color:var(--wb-bg)]"
                        >
                          {linkLabel(link.id)}
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <CompareColumn />
          </div>
        </div>

        {/* Bottom bar */}
        <div className="border-t border-[color:var(--wb-rule)] pt-6 flex flex-col sm:flex-row gap-2 justify-between items-start sm:items-center">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-code text-[12px] text-[color:var(--wb-sub)]">
              © {new Date().getFullYear()} Wafflebase
            </span>
            {SITE_PAGES.map((page) => (
              <a
                key={page.href}
                href={page.href}
                className="font-code text-[12px] text-[color:var(--wb-sub)] hover:text-[color:var(--wb-ink)] no-underline transition-colors"
              >
                {page.label}
              </a>
            ))}
          </div>
          <LanguagePicker />
        </div>
      </div>
    </footer>
  );
}

/**
 * The comparison pages, as router `Link`s: they are app routes (each also
 * ships as a real HTML file, so a cold GET answers 200; see
 * `compare-pages/plugin.ts`). Labels are the plain product names, plus the
 * index page.
 */
function CompareColumn() {
  const t = compareMessages();
  const link =
    "text-[14px] text-[color:var(--wb-sub)] no-underline hover:text-[color:var(--wb-ink)] transition-colors rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--wb-syrup)]/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[color:var(--wb-bg)]";
  return (
    <div>
      <h4 className="font-code text-[11.5px] uppercase tracking-[0.14em] text-[color:var(--wb-syrup-deep)] m-0 mb-3">
        {t.footerColumn}
      </h4>
      <ul className="space-y-2 list-none p-0 m-0">
        {COMPETITORS.map((c) => (
          <li key={c.slug}>
            <Link to={competitorHref(c.slug)} className={link}>
              {c.name}
            </Link>
          </li>
        ))}
        <li>
          <Link to={COMPARE_INDEX.href} className={link}>
            {t.allComparisons}
          </Link>
        </li>
      </ul>
    </div>
  );
}

/**
 * The UI language, in the footer where a visitor looks for it. English is
 * the default everywhere; a pick is stored in this browser (and on the
 * account when signed in) and the page reloads into it, as from Settings.
 * Each name is written in its own language, so a reader can find theirs.
 */
export function LanguagePicker({
  reload = () => window.location.reload(),
}: {
  /** Injected by tests; jsdom cannot reload. */
  reload?: () => void;
}) {
  const t = homeMessages().footer;
  // Held while the page waits to reload, so a second click cannot race.
  const [pending, setPending] = useState<Locale | null>(null);
  const current = pending ?? getLocale();
  const pick = (locale: Locale) => {
    if (locale === current || pending) return;
    if (applyLocaleChoice(locale, reload)) setPending(locale);
    else toast.error(t.languageFailed);
  };
  return (
    <nav
      aria-label={t.language}
      className="-mx-1 flex items-center gap-1 font-code text-[12px]"
    >
      {LOCALES.map((locale, i) => (
        <span key={locale} className="flex items-center gap-1">
          {i > 0 && (
            <span aria-hidden="true" className="text-[color:var(--wb-rule)]">
              /
            </span>
          )}
          <button
            type="button"
            lang={locale}
            aria-current={locale === current ? "true" : undefined}
            disabled={pending !== null}
            onClick={() => pick(locale)}
            className={
              locale === current
                ? "cursor-default px-1 text-[color:var(--wb-ink)] underline decoration-[color:var(--wb-syrup)] underline-offset-4"
                : "cursor-pointer px-1 text-[color:var(--wb-sub)] hover:text-[color:var(--wb-ink)] transition-colors disabled:cursor-default"
            }
          >
            {LOCALE_NAMES[locale]}
          </button>
        </span>
      ))}
    </nav>
  );
}
