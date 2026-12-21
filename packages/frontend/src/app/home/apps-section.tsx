import { useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import { cn } from "@/lib/utils";
import appStoreBadge from "@/assets/home/app-store-badge.svg";
import { WbButton } from "./primitives/wb-button";
import { homeMessages } from "./messages";
import { DESKTOP_GUIDE_URL, IOS_GUIDE_URL } from "./docs-links";
import {
  APP_STORE_URL,
  currentDesktopPlatform,
  MAC_DOWNLOAD_URL,
  type DesktopPlatform,
  offerDesktopDownload,
} from "./desktop-download";

const MAC_FILE = "Wafflebase_universal.dmg";

const ROW = "flex flex-wrap text-left items-center gap-x-5 gap-y-3 py-4";
const ROW_TITLE = "text-[15px] font-semibold text-[color:var(--wb-ink)]";
const ROW_SUB = "text-[14px] text-[color:var(--wb-sub)]";

/**
 * The apps' download row, inside the "own it" section: the iPhone and iPad
 * app on the App Store, the macOS `.dmg`, and the platforms still to come.
 * Compact on purpose; the apps are a way in, not a section of their own.
 *
 * Each visitor's own platform gets the filled action: the `.dmg` on a Mac,
 * the App Store on an iPhone or iPad (the badge is Apple's own artwork, used
 * unmodified per Apple's marketing guidelines, so it is never restyled into a
 * syrup button). A phone or tablet is never handed a `.dmg` it cannot open.
 *
 * Absent inside the app shells (macOS and iOS alike), which render this page
 * when signed out: offering the app to someone already in it is noise.
 */
export function AppsSection() {
  // Read once: neither the platform nor the shell changes while the page is up.
  const [platform] = useState<DesktopPlatform>(currentDesktopPlatform);
  if (!offerDesktopDownload()) return null;

  const t = homeMessages().apps;
  const onPhone = platform === "ios" || platform === "android";
  const iosGuide = (
    <GuideLink href={IOS_GUIDE_URL} lead={platform === "ios"}>
      {t.iosGuide}
    </GuideLink>
  );

  return (
    <div
      id="apps"
      role="region"
      aria-labelledby="apps-title"
      className="mt-10 md:mt-12 scroll-mt-24"
    >
      <div className="flex flex-col gap-1 md:flex-row md:items-baseline md:justify-between md:gap-6 mb-3">
        <h3
          id="apps-title"
          className="m-0 font-body font-semibold text-[17px] text-[color:var(--wb-ink)]"
        >
          {t.title}
        </h3>
        <p className="m-0 text-[14px] text-[color:var(--wb-sub)] text-pretty">
          {t.sub}
        </p>
      </div>

      {platform === "android" && (
        <p className="m-0 mb-3 text-[14px] leading-[1.55] text-[color:var(--wb-sub)] text-pretty">
          {t.androidNote}
        </p>
      )}

      {/* One ruled row per platform; side by side from md up. */}
      <ul className="list-none m-0 p-0 grid grid-cols-1 md:grid-cols-[1fr_1.3fr_0.7fr] md:gap-x-8 border-y border-[color:var(--wb-rule)] divide-y md:divide-y-0 divide-[color:var(--wb-rule)]">
        <li data-platform="ios" className={ROW}>
          <div className="min-w-0 flex-1 basis-[160px]">
            <div className="flex flex-wrap items-baseline gap-x-2.5">
              <span className={ROW_TITLE}>{t.ios}</span>
              <span className={ROW_SUB}>{t.iosRequirement}</span>
            </div>
            <div className="mt-1 text-[13px] text-[color:var(--wb-sub)]">
              {t.iosSignIn}
            </div>
          </div>
          {/* Apple's badge, unmodified, at its 40px on-screen minimum;
              the row's padding keeps its quarter-height clear space. */}
          <a
            href={APP_STORE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 rounded-[7px] outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--wb-syrup)]/40 focus-visible:ring-offset-2 focus-visible:ring-offset-[color:var(--wb-bg)]"
          >
            <img
              src={appStoreBadge}
              alt={t.appStore}
              width={120}
              height={40}
              className="block h-10 w-auto"
            />
          </a>
        </li>

        <li data-platform="mac" className={ROW}>
          <div className="min-w-0 flex-1 basis-[160px]">
            <div className="flex flex-wrap items-baseline gap-x-2.5">
              <span className={ROW_TITLE}>macOS</span>
              <span className={ROW_SUB}>{t.macRequirement}</span>
            </div>
            <div className="font-code mt-1 text-[12.5px] text-[color:var(--wb-sub)] break-all">
              {MAC_FILE}
            </div>
          </div>
          {onPhone ? (
            <span className={ROW_SUB}>{t.downloadOnMac}</span>
          ) : (
            <WbButton asChild variant={platform === "mac" ? "primary" : "ghost"}>
              <a href={MAC_DOWNLOAD_URL}>
                <Download className="size-4" aria-hidden="true" />
                {t.downloadMac}
              </a>
            </WbButton>
          )}
        </li>

        <li data-platform="coming" className={ROW}>
          <div className="min-w-0 flex-1 basis-[160px]">
            <span className={ROW_TITLE}>{t.windowsLinux}</span>
          </div>
          <span className={ROW_SUB}>{t.comingLater}</span>
        </li>
      </ul>

      {/* The visitor's own platform's guide leads, in syrup; the other
          stays quiet, so only one link carries the accent. On a phone the
          App Store badge is the action and the iPhone guide follows it;
          elsewhere the Mac notes come first. */}
      <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
        {platform === "ios" && iosGuide}
        <GuideLink href={DESKTOP_GUIDE_URL} lead={!onPhone}>
          {t.macGuide}
        </GuideLink>
        {platform !== "ios" && iosGuide}
      </div>
    </div>
  );
}

/**
 * A guide in the docs site. A plain `<a href>`, never a router `Link`:
 * `/docs` is a separate VitePress site, and `Link` would route it into the SPA.
 */
function GuideLink({
  href,
  lead,
  children,
}: {
  href: string;
  lead: boolean;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      className={cn(
        "inline-block text-[14px] font-medium no-underline underline-offset-2 hover:underline",
        lead ? "text-[color:var(--wb-syrup-deep)]" : "text-[color:var(--wb-sub)]",
      )}
    >
      {children}
    </a>
  );
}
