import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { fetchAuthProviders } from "@/api/auth";
import { LoginForm } from "@/components/login-form";
import { WaffleLogo } from "@/components/waffle-logo";
import { RulerBackdrop } from "@/app/home/primitives/ruler-backdrop";
import { ThemeToggle } from "@/app/home/primitives/theme-toggle";
import { useBrandFonts } from "@/lib/brand-fonts";
import { useBrandGround } from "@/app/home/brand-ground";
import { DOCUMENTATION_URL, SITE_PAGES } from "@/app/home/site-pages";
import { setPageTitle } from "@/lib/page-title";
import { loginPageMessages } from "./messages";

const GITHUB_URL = "https://github.com/wafflebase/wafflebase";

/**
 * Renders the login page.
 */
export default function LoginPage() {
  const [searchParams] = useSearchParams();
  useBrandFonts();
  useBrandGround();
  // Which providers this deployment actually has — Google is optional and
  // configured server-side. Starts false so the page renders GitHub straight
  // away rather than waiting on a request; the call never rejects, so an
  // unreachable backend degrades to GitHub only.
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [githubEnabled, setGithubEnabled] = useState(true);
  // Accounts with their own password, for an install with no OAuth app.
  const [localEnabled, setLocalEnabled] = useState(false);
  // Sign in with Apple, optional the same way.
  const [appleEnabled, setAppleEnabled] = useState(false);
  // The deployment's own OpenID Connect provider, by name.
  const [oidcName, setOidcName] = useState<string | null>(null);
  // The reviewer email + password form, on only where accounts are set.
  const [reviewEnabled, setReviewEnabled] = useState(false);

  useEffect(() => {
    setPageTitle(loginPageMessages().pageTitle);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchAuthProviders().then((providers) => {
      if (cancelled) return;
      setGithubEnabled(providers.github);
      setLocalEnabled(providers.local);
      setGoogleEnabled(providers.google);
      setAppleEnabled(providers.apple);
      setOidcName(providers.oidc?.name ?? null);
      setReviewEnabled(providers.review);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="relative min-h-app bg-[color:var(--wb-bg)] text-[color:var(--wb-ink)] overflow-hidden flex flex-col">
      {/* Header — mirrors the homepage NavBar layout for consistent logo
          placement when navigating between / and /login. */}
      <header className="relative z-10 px-4 md:px-12 py-3.5">
        <div className="flex justify-between items-center max-w-[1200px] mx-auto">
          <Link
            to="/"
            className="wordmark inline-flex items-center gap-2.5 text-[19px] text-[color:var(--wb-ink)] no-underline"
          >
            <WaffleLogo size={28} />
            Wafflebase
          </Link>
          <ThemeToggle />
        </div>
      </header>

      {/* Card */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-6 py-10 md:py-16">
        <RulerBackdrop className="opacity-40 dark:opacity-25" />
        <div className="relative z-10 w-full max-w-[400px]">
          <div
            className="rounded-2xl border border-[color:var(--wb-rule)] bg-[color:var(--wb-paper)] px-7 py-8 md:px-9 md:py-10"
            style={{
              boxShadow:
                "0 1px 0 rgba(42,30,18,0.04), 0 30px 60px -32px rgba(42,30,18,0.22)",
            }}
          >
            {/* `?returnTo=` is forwarded to the backend, which re-validates
                it and refuses anything that is not a same-origin path — so a
                crafted /login?returnTo= URL cannot make this an open
                redirect. Used by /t/:id so a template link survives sign-in. */}
            <LoginForm
              error={searchParams.get("error")}
              returnTo={searchParams.get("returnTo")}
              githubEnabled={githubEnabled}
              localEnabled={localEnabled}
              googleEnabled={googleEnabled}
              appleEnabled={appleEnabled}
              oidcName={oidcName}
              reviewEnabled={reviewEnabled}
              reviewOpen={searchParams.get("review") === "1"}
            />
          </div>

          <p className="text-center text-[12.5px] font-code text-[color:var(--wb-sub)] mt-6">
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="no-underline hover:text-[color:var(--wb-ink)] transition-colors"
            >
              GitHub
            </a>
            <span className="mx-2 opacity-50">·</span>
            {/* A page navigation, not a <Link>: the docs are a separate site,
                not a route of this app (see `DOCUMENTATION_URL`). */}
            <a
              href={DOCUMENTATION_URL}
              className="no-underline hover:text-[color:var(--wb-ink)] transition-colors"
            >
              {loginPageMessages().docs}
            </a>
            {/* Static pages, not routes — see `SITE_PAGES`. */}
            {SITE_PAGES.map((page) => (
              <span key={page.href}>
                <span className="mx-2 opacity-50">·</span>
                <a
                  href={page.href}
                  className="no-underline hover:text-[color:var(--wb-ink)] transition-colors"
                >
                  {page.label}
                </a>
              </span>
            ))}
          </p>
        </div>
      </main>
    </div>
  );
}
