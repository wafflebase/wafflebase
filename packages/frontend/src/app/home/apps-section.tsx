import { useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import { cn } from "@/lib/utils";
import appStoreBadge from "@/assets/home/app-store-badge.svg";
import { deviceShots } from "@/assets/home/shots";
import { SectionHead } from "./primitives/section-head";
import { Shot } from "./primitives/shot";
import { WbButton } from "./primitives/wb-button";
import {
  APP_STORE_URL,
  currentDesktopPlatform,
  DESKTOP_GUIDE_PATH,
  IOS_GUIDE_PATH,
  MAC_DOWNLOAD_URL,
  type DesktopPlatform,
  offerDesktopDownload,
} from "./desktop-download";

const MAC_FILE = "Wafflebase_universal.dmg";

/** The one visitor told something the rows below do not already say. */
const ANDROID_NOTE =
  "There is no app for this phone yet. Wafflebase works in its browser.";

const ROW = "flex flex-wrap text-left items-center gap-x-6 gap-y-3 py-5";
const ROW_TITLE = "text-[17px] font-semibold text-[color:var(--wb-ink)]";
const ROW_SUB = "text-[14px] text-[color:var(--wb-sub)]";

/**
 * The apps' download entry: the iPhone and iPad app on the App Store, the
 * macOS `.dmg`, and the platforms still to come, beside a picture of the
 * iPad and iPhone apps.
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

  const onPhone = platform === "ios" || platform === "android";
  const iosGuide = (
    <GuideLink href={IOS_GUIDE_PATH} lead={platform === "ios"}>
      iPhone and iPad guide →
    </GuideLink>
  );

  return (
    <section
      id="apps"
      aria-labelledby="apps-title"
      className="bg-[color:var(--wb-bg)] py-16 md:py-20 px-6 md:px-8"
    >
      <div className="max-w-[1200px] mx-auto grid gap-12 md:gap-16 md:grid-cols-[1fr_1.15fr] md:items-center">
        <div>
          {/* Left beside the devices from md up; centred above them, where
              the section stacks and every other section head is centred. */}
          <SectionHead
            align="left"
            className="mb-8 md:mb-8 text-center md:text-left [&>p]:mx-auto md:[&>p]:mx-0"
            titleId="apps-title"
            title="On your Mac, iPhone and iPad"
            sub="The apps open wafflebase.io, or your team's own server."
          />

          {platform === "android" && (
            <p className="m-0 mb-4 text-center md:text-left text-[14px] leading-[1.55] text-[color:var(--wb-sub)] text-pretty">
              {ANDROID_NOTE}
            </p>
          )}

          <ul className="list-none m-0 p-0 border-y border-[color:var(--wb-rule)] divide-y divide-[color:var(--wb-rule)]">
            <li data-platform="ios" className={ROW}>
              <div className="min-w-0 flex-1 basis-[220px]">
                <div className="flex flex-wrap items-baseline gap-x-2.5">
                  <span className={ROW_TITLE}>iPhone and iPad</span>
                  <span className={ROW_SUB}>iOS 16.4 or later</span>
                </div>
                <div className="mt-1 text-[13px] text-[color:var(--wb-sub)]">
                  Sign in with GitHub or Apple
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
                  alt="Download on the App Store"
                  width={120}
                  height={40}
                  className="block h-10 w-auto"
                />
              </a>
            </li>

            <li data-platform="mac" className={ROW}>
              <div className="min-w-0 flex-1 basis-[220px]">
                <div className="flex flex-wrap items-baseline gap-x-2.5">
                  <span className={ROW_TITLE}>macOS</span>
                  <span className={ROW_SUB}>Apple silicon and Intel</span>
                </div>
                <div className="font-code mt-1 text-[12.5px] text-[color:var(--wb-sub)] break-all">
                  {MAC_FILE}
                </div>
              </div>
              {onPhone ? (
                <span className={ROW_SUB}>Download it on a Mac</span>
              ) : (
                <WbButton asChild variant={platform === "mac" ? "primary" : "ghost"}>
                  <a href={MAC_DOWNLOAD_URL}>
                    <Download className="size-4" aria-hidden="true" />
                    Download for macOS
                  </a>
                </WbButton>
              )}
            </li>

            <li data-platform="coming" className={ROW}>
              <div className="min-w-0 flex-1 basis-[220px]">
                <span className={ROW_TITLE}>Windows and Linux</span>
              </div>
              <span className={ROW_SUB}>Coming later</span>
            </li>
          </ul>

          {/* The visitor's own platform's guide leads, in syrup; the other
              stays quiet, so only one link carries the accent. On a phone
              the App Store badge is the action and the iPhone guide follows
              it; elsewhere the Mac notes come first. */}
          <div className="mt-5 flex flex-wrap justify-center md:justify-start gap-x-6 gap-y-2">
            {platform === "ios" && iosGuide}
            <GuideLink href={DESKTOP_GUIDE_PATH} lead={!onPhone}>
              Mac install notes →
            </GuideLink>
            {platform !== "ios" && iosGuide}
          </div>
        </div>

        <Devices />
      </div>
    </section>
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

const PANEL_SHADOW =
  "0 1px 0 rgba(42,30,18,0.04), 0 30px 60px -32px rgba(42,30,18,0.18)";

/**
 * The iPad (landscape) with the iPhone (portrait) overlapping its lower
 * right corner. Real screenshots in plain rounded panels: the brand-panel
 * shadow and a paper rim, not a drawn bezel, so nothing imitates hardware.
 * The iPhone hangs inside the box's own padding, so it never pushes the
 * page sideways on a phone.
 */
function Devices() {
  return (
    <div className="relative mx-auto w-full max-w-[600px] pr-[14%] pb-[12%]">
      <div
        className="rounded-[18px] border border-[color:var(--wb-rule)] bg-[color:var(--wb-paper)] p-1.5"
        style={{ boxShadow: PANEL_SHADOW }}
      >
        <Shot
          shot={deviceShots.ipad}
          alt="Wafflebase on an iPad in landscape, with the desktop layout"
          sizes="(min-width: 768px) 480px, 86vw"
          className="rounded-[12px]"
        />
      </div>
      <div
        className="absolute right-0 bottom-0 w-[30%] rounded-[22px] border border-[color:var(--wb-rule)] bg-[color:var(--wb-paper)] p-1"
        style={{ boxShadow: PANEL_SHADOW }}
      >
        <Shot
          shot={deviceShots.iphone}
          alt="Wafflebase chat on an iPhone, in the phone layout"
          sizes="(min-width: 768px) 180px, 30vw"
          className="rounded-[18px]"
        />
      </div>
    </div>
  );
}
