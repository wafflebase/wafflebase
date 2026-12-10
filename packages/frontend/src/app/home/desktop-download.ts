import { isDesktopShell } from "@/lib/service-worker";

/**
 * Where the desktop app downloads from, and which one a visitor is offered
 * first.
 *
 * The asset names are pinned by `scripts/test/desktop-release.test.mjs`: the
 * release workflow uploads exactly these, and `releases/latest/download/…`
 * follows every server release because the app ships with it. Change them
 * there first.
 */
const RELEASES = "https://github.com/wafflebase/wafflebase/releases/latest/download";

export const MAC_DOWNLOAD_URL = `${RELEASES}/Wafflebase_universal.dmg`;

/**
 * The first release whose GitHub release carries the desktop assets (#1206).
 * Before it, `releases/latest/download/…` answers 404, so a frontend older
 * than it offers no download at all. The frontend deploys from main at the
 * root version, which reaches this only in the release that publishes the
 * assets; the gap left is that release's own desktop run (about half an
 * hour, docs/design/desktop-app.md §7).
 */
export const FIRST_DESKTOP_RELEASE = "0.6.19";

/** Whether `version` (default: this build's) is at or past the first desktop release. */
export function desktopDownloadsPublished(version: string = __APP_VERSION__): boolean {
  const parse = (v: string) =>
    v.replace(/^v/, "").split(/[-+]/)[0].split(".").map((n) => Number(n) || 0);
  const [a, b] = [parse(version), parse(FIRST_DESKTOP_RELEASE)];
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return true;
}

/**
 * Whether the homepage advertises the download at all: only once a release
 * carries it, and never inside the desktop app itself.
 */
export function offerDesktopDownload(version: string = __APP_VERSION__): boolean {
  return desktopDownloadsPublished(version) && !isDesktopShell();
}

/**
 * Install notes in the docs site. A plain `<a href>`, never a router `Link`:
 * `/docs` is a separate VitePress site, and `Link` would route it into the SPA.
 */
export const DESKTOP_GUIDE_PATH = "/docs/start/desktop";

/** The iPhone and iPad app's guide in the docs site; a plain `<a href>`, as above. */
export const IOS_GUIDE_PATH = "/docs/start/ios";

/**
 * The iPhone and iPad app's App Store page. Region-neutral on purpose: Apple
 * redirects it to the visitor's own storefront, where a `/us/` link would
 * land everyone on the US one. One universal app for iPhone and iPad; the
 * Mac stays on the notarized `.dmg` above (docs/design/desktop-app.md §7).
 */
export const APP_STORE_URL = "https://apps.apple.com/app/id6842273939";

/** The visitor's platform, as far as choosing a download goes. */
export type DesktopPlatform = "mac" | "windows" | "ios" | "android" | "other";

/** The parts of `navigator` the choice reads; a parameter so tests can pass one. */
type PlatformProbe = {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  userAgentData?: { platform?: string; mobile?: boolean };
};

/**
 * Which download a visitor is offered first. A Mac visitor gets the `.dmg`,
 * an iPhone or iPad visitor the App Store. Windows and Linux are told their
 * builds are coming (the Windows build is not Authenticode-signed yet,
 * docs/design/desktop-app.md §7); Windows stays its own answer so it is
 * ready when that build ships. Any other phone or tablet reads as
 * `android`: there is no app for it, and it must not be handed a `.dmg`.
 *
 * iPadOS reports itself as a Mac (`MacIntel`, a desktop Safari UA), so a Mac
 * with a touch screen is read as an iPad: no Mac has one.
 */
export function detectDesktopPlatform(nav: PlatformProbe | undefined): DesktopPlatform {
  if (!nav) return "other";
  const ua = nav.userAgent ?? "";
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  if (nav.userAgentData?.mobile || /Android|Mobile/i.test(ua)) {
    return "android";
  }
  // Client hints first: `navigator.platform` is frozen and deprecated, but it
  // is all Safari and Firefox offer.
  const platform = nav.userAgentData?.platform || nav.platform || "";
  if (/^mac/i.test(platform) || (!platform && /Macintosh/.test(ua))) {
    return (nav.maxTouchPoints ?? 0) > 1 ? "ios" : "mac";
  }
  if (/^win/i.test(platform) || (!platform && /Windows/.test(ua))) {
    return "windows";
  }
  return "other";
}

export function currentDesktopPlatform(): DesktopPlatform {
  return detectDesktopPlatform(
    typeof navigator === "undefined" ? undefined : (navigator as PlatformProbe),
  );
}
