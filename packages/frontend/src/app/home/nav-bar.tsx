import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Menu, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { scrollToHashTarget } from "./hash-scroll";
import { WaffleLogo } from "@/components/waffle-logo";
import { ThemeToggle } from "./primitives/theme-toggle";
import { WbButton } from "./primitives/wb-button";
import { homeMessages } from "./messages";
import { DOCUMENTATION_URL } from "./site-pages";

const SCROLL_BORDER_THRESHOLD = 8;

/**
 * A row of the phone menu: 15px brand-small text in a 48px row (12px above
 * and below a 24px line), so every link clears the 44px touch floor rather
 * than being a 20px line of text in a 12px gap.
 */
const MOBILE_LINK =
  "py-3 text-[15px] leading-6 text-[color:var(--wb-sub)] no-underline hover:text-[color:var(--wb-ink)]";

export function NavBar({
  workspacePath,
  signInTo = "/login",
}: {
  workspacePath: string | null;
  /**
   * Where the signed-out CTA goes. `/templates` overrides it to carry a
   * `returnTo`, so a visitor who signs in from the gallery comes back to the
   * gallery instead of being dropped at a workspace root.
   */
  signInTo?: string;
}) {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const handler = () => setScrolled(window.scrollY > SCROLL_BORDER_THRESHOLD);
    handler();
    window.addEventListener("scroll", handler, { passive: true });
    return () => window.removeEventListener("scroll", handler);
  }, []);
  const t = homeMessages().nav;

  return (
    <nav
      className={cn(
        "sticky top-0 z-50 px-4 md:px-12 py-3.5 backdrop-blur-md transition-colors border-b",
        scrolled
          ? "border-[color:var(--wb-rule)]/60"
          : "border-transparent",
      )}
      style={{
        background: "color-mix(in srgb, var(--wb-bg) 80%, transparent)",
      }}
    >
      <div className="flex justify-between items-center max-w-[1200px] mx-auto">
        <Link
          to="/"
          className="wordmark flex items-center gap-2.5 text-[19px] text-[color:var(--wb-ink)] no-underline"
        >
          <WaffleLogo size={28} />
          Wafflebase
        </Link>

        {/* Desktop nav */}
        <div className="hidden md:flex items-center gap-7 text-[14.5px] text-[color:var(--wb-sub)]">
          {/* `Link to="/#features"`, not `<a href="#features">`: this nav also
              mounts on `/templates` and `/t/:id`, where a bare fragment points
              at nothing. A raw `<a href="/#features">` would be wrong too —
              the router has a `basename`, and only `Link` applies it. See
              `hash-scroll.ts` for what the swap costs and why both callers
              are needed. */}
          <Link
            to="/#features"
            onClick={() => scrollToHashTarget("features")}
            className="no-underline hover:text-[color:var(--wb-ink)] transition-colors"
          >
            {t.features}
          </Link>
          <Link
            to="/#agents"
            onClick={() => scrollToHashTarget("agents")}
            className="no-underline hover:text-[color:var(--wb-ink)] transition-colors"
          >
            {t.agents}
          </Link>
          {/* `Link`, not `<a href>`: this is an in-SPA route, so it must go
              through the router's basename. The docs link beside it is an
              anchor because it is a separate VitePress site. */}
          <Link
            to="/templates"
            className="no-underline hover:text-[color:var(--wb-ink)] transition-colors"
          >
            {t.templates}
          </Link>
          <a
            href={DOCUMENTATION_URL}
            className="no-underline hover:text-[color:var(--wb-ink)] transition-colors"
          >
            {t.documentation}
          </a>
          <a
            href="https://github.com/wafflebase/wafflebase"
            target="_blank"
            rel="noopener noreferrer"
            className="no-underline hover:text-[color:var(--wb-ink)] transition-colors"
          >
            GitHub
          </a>
        </div>

        <div className="flex items-center gap-2.5">
          <ThemeToggle className="hidden md:inline-flex" />
          <WbButton asChild variant="primary" className="hidden md:inline-flex">
            <Link to={workspacePath ?? signInTo}>
              {workspacePath ? t.goToWorkspace : t.signIn}
            </Link>
          </WbButton>
          {/* Mobile hamburger */}
          <button
            type="button"
            onClick={() => setOpen(!open)}
            // 44px on a touch screen, the floor every phone control keeps.
            className="md:hidden -mr-1.5 pointer-coarse:-mr-2 inline-flex size-9 pointer-coarse:size-11 items-center justify-center rounded-full text-[color:var(--wb-ink)] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--wb-syrup)]/40"
            aria-label={t.toggleMenu}
            aria-expanded={open}
            aria-controls="mobile-menu"
          >
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>
      </div>

      {/* Mobile dropdown */}
      {open && (
        <div
          id="mobile-menu"
          className="md:hidden mt-3 pb-2 flex flex-col border-t border-[color:var(--wb-rule)] pt-2"
        >
          <Link
            to="/#features"
            onClick={() => {
              setOpen(false);
              scrollToHashTarget("features");
            }}
            className={MOBILE_LINK}
          >
            {t.features}
          </Link>
          <Link
            to="/#agents"
            onClick={() => {
              setOpen(false);
              scrollToHashTarget("agents");
            }}
            className={MOBILE_LINK}
          >
            {t.agents}
          </Link>
          <Link
            to="/templates"
            onClick={() => setOpen(false)}
            className={MOBILE_LINK}
          >
            {t.templates}
          </Link>
          <a
            href={DOCUMENTATION_URL}
            onClick={() => setOpen(false)}
            className={MOBILE_LINK}
          >
            {t.documentation}
          </a>
          <a
            href="https://github.com/wafflebase/wafflebase"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setOpen(false)}
            className={MOBILE_LINK}
          >
            GitHub
          </a>
          <div className="flex items-center gap-3 pt-3">
            <ThemeToggle className="pointer-coarse:size-11" />
            <WbButton
              asChild
              variant="primary"
              className="flex-1 pointer-coarse:min-h-11"
            >
              <Link
                to={workspacePath ?? signInTo}
                onClick={() => setOpen(false)}
              >
                {workspacePath ? t.goToWorkspace : t.signIn}
              </Link>
            </WbButton>
          </div>
        </div>
      )}
    </nav>
  );
}
