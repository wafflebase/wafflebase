import { useState } from "react";
import { Link } from "react-router-dom";
import { currentDesktopPlatform, offerDesktopDownload } from "./desktop-download";
import { scrollToHashTarget } from "./hash-scroll";
import { RulerBackdrop } from "./primitives/ruler-backdrop";
import { WbButton } from "./primitives/wb-button";
import { homeMessages } from "./messages";

const GITHUB_URL = "https://github.com/wafflebase/wafflebase";

/** Plain anchors: `/docs` is a separate VitePress site, not an SPA route. */
export const CONNECT_AGENT_PATH = "/docs/agents/connect";
export const SELF_HOST_PATH = "/docs/developers/self-hosting/deploy";

/** Links in the plain-text facts line: a resting rule-colored underline
 * tells them apart from the text beside them. */
const META_LINK =
  "text-[color:var(--wb-sub)] underline decoration-[color:var(--wb-rule)] underline-offset-2 hover:text-[color:var(--wb-ink)] hover:decoration-current transition-colors";

/**
 * One idea — people and agents in the same live document, on servers you
 * own — and one door per audience: the hosted workspace, an agent, a server.
 * GitHub is a fact in the deploy line, not a fourth door.
 */
export function HeroSection({
  workspacePath,
}: {
  workspacePath: string | null;
}) {
  // A Mac or an iPhone/iPad visitor is nudged toward the apps row, which has
  // a build for them; anyone else would follow it to a build they cannot
  // run, and the app shells get no nudge toward themselves.
  const [appsLink] = useState(() => {
    if (!offerDesktopDownload()) return null;
    const platform = currentDesktopPlatform();
    if (platform === "mac") return "mac";
    if (platform === "ios") return "ios";
    return null;
  });
  const t = homeMessages().hero;
  return (
    <section className="relative bg-[color:var(--wb-bg)] overflow-hidden">
      <RulerBackdrop />
      <div className="relative z-10 max-w-[1040px] mx-auto px-6 md:px-8 pt-16 pb-14 md:pt-28 md:pb-20 text-center">
        <div className="flex flex-col items-center">
          <h1
            className="font-display font-semibold text-[color:var(--wb-ink)] leading-[1.06] tracking-[-0.025em] text-[clamp(34px,5.6vw,66px)] m-0 mb-6 text-balance"
            style={{ fontFeatureSettings: "'ss01' on, 'ss02' on" }}
          >
            <span className="block">{t.titleLead}</span>
            <em className="block font-medium italic text-[color:var(--wb-syrup-deep)]">
              {t.titleEmphasis}
            </em>
            <span className="block">{t.titleTail}</span>
          </h1>

          <p className="text-[color:var(--wb-sub)] leading-[1.55] text-[clamp(17px,1.4vw,19px)] max-w-[660px] m-0 mb-10 text-pretty">
            {t.sub}
          </p>

          {/* Three doors, one filled. On a phone they stack as one column
              at one width rather than wrapping into pills of whatever width
              their labels happen to be. */}
          <div
            role="group"
            aria-label={t.ctaLabel}
            className="flex w-full flex-col items-center gap-3 sm:w-auto sm:flex-row sm:justify-center"
          >
            <WbButton
              asChild
              variant="primary"
              size="lg"
              className="w-full max-w-[320px] sm:w-auto"
            >
              <Link to={workspacePath ?? "/login"}>
                {workspacePath ? t.goToWorkspace : t.start}
              </Link>
            </WbButton>
            <WbButton
              asChild
              variant="ghost"
              size="lg"
              className="w-full max-w-[320px] sm:w-auto"
            >
              <a href={CONNECT_AGENT_PATH}>
                <AgentIcon /> {t.connectAgent}
              </a>
            </WbButton>
            <WbButton
              asChild
              variant="ghost"
              size="lg"
              className="w-full max-w-[320px] sm:w-auto"
            >
              <a href={SELF_HOST_PATH}>
                <ServerIcon /> {t.selfHost}
              </a>
            </WbButton>
          </div>

          {/* How it runs, in one line of facts. */}
          <p className="mt-7 mb-0 flex flex-col sm:flex-row sm:flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-[14px] text-[color:var(--wb-sub)]">
            <span>{t.deployModes}</span>
            <span aria-hidden="true" className="hidden sm:inline text-[color:var(--wb-rule)]">
              ·
            </span>
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={META_LINK}
            >
              {t.github}
            </a>
            {appsLink && (
              <>
                <span aria-hidden="true" className="hidden sm:inline text-[color:var(--wb-rule)]">
                  ·
                </span>
                <Link
                  to="/#apps"
                  onClick={() => scrollToHashTarget("apps")}
                  className={META_LINK}
                >
                  {appsLink === "mac" ? t.alsoMac : t.alsoIos}
                </Link>
              </>
            )}
          </p>
        </div>
      </div>
    </section>
  );
}

/** A spark: the agent. Same 16px, 1.5 stroke as the rest of the page. */
function AgentIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M8 1.75v3M8 11.25v3M1.75 8h3M11.25 8h3M3.6 3.6l2.1 2.1M10.3 10.3l2.1 2.1M3.6 12.4l2.1-2.1M10.3 5.7l2.1-2.1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Two stacked racks: a server you run. */
function ServerIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2" y="2.25" width="12" height="4.75" rx="1.25" stroke="currentColor" strokeWidth="1.5" />
      <rect x="2" y="9" width="12" height="4.75" rx="1.25" stroke="currentColor" strokeWidth="1.5" />
      <path d="M4.75 4.6h.01M4.75 11.35h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
