import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
// This build's version is whatever the root package says today, which may
// predate the first release that carries the app; the components read it
// through `offerDesktopDownload`, so pin the version they see here.
const appVersion = vi.hoisted(() => ({ current: "0.6.19" }));
vi.mock("../desktop-download", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../desktop-download")>();
  return {
    ...actual,
    offerDesktopDownload: (version?: string) =>
      actual.offerDesktopDownload(version ?? appVersion.current),
  };
});

import {
  APP_STORE_URL,
  desktopDownloadsPublished,
  detectDesktopPlatform,
  FIRST_DESKTOP_RELEASE,
  MAC_DOWNLOAD_URL,
} from "../desktop-download";
import { DESKTOP_GUIDE_URL, IOS_GUIDE_URL } from "../docs-links";
import { AppsSection } from "../apps-section";
import { HeroSection } from "../hero-section";
import { Footer } from "../footer";
import { scrollToHashTarget } from "../hash-scroll";

const MAC_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const WINDOWS_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const LINUX_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36";

function stubNavigator(probe: {
  userAgent: string;
  platform: string;
  maxTouchPoints?: number;
}) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(probe.userAgent);
  vi.spyOn(navigator, "platform", "get").mockReturnValue(probe.platform);
  // jsdom has no `maxTouchPoints` to spy on; define it, removed afterEach.
  Object.defineProperty(navigator, "maxTouchPoints", {
    configurable: true,
    get: () => probe.maxTouchPoints ?? 0,
  });
}

function renderSection() {
  return render(<AppsSection />);
}

afterEach(() => {
  appVersion.current = FIRST_DESKTOP_RELEASE;
  vi.restoreAllMocks();
  delete (navigator as { maxTouchPoints?: number }).maxTouchPoints;
  delete (window as { __WAFFLEBASE_DESKTOP__?: unknown }).__WAFFLEBASE_DESKTOP__;
});

describe("detectDesktopPlatform", () => {
  it.each([
    ["mac", { userAgent: MAC_UA, platform: "MacIntel" }],
    ["windows", { userAgent: WINDOWS_UA, platform: "Win32" }],
    ["other", { userAgent: LINUX_UA, platform: "Linux x86_64" }],
    ["ios", { userAgent: IPHONE_UA, platform: "iPhone" }],
    ["android", { userAgent: ANDROID_UA, platform: "Linux armv81" }],
    // iPadOS asks for the desktop site and reports itself as a Mac.
    ["ios", { userAgent: MAC_UA, platform: "MacIntel", maxTouchPoints: 5 }],
  ] as const)("reads %s from %j", (expected, probe) => {
    expect(detectDesktopPlatform(probe)).toBe(expected);
  });

  // Every other signal says Mac here, so only the hints can produce the
  // answer: precedence, not agreement.
  it("prefers client hints over the frozen navigator.platform", () => {
    expect(
      detectDesktopPlatform({
        userAgent: MAC_UA,
        platform: "MacIntel",
        userAgentData: { platform: "Windows", mobile: false },
      }),
    ).toBe("windows");
    expect(
      detectDesktopPlatform({
        userAgent: MAC_UA,
        platform: "MacIntel",
        userAgentData: { platform: "Android", mobile: true },
      }),
    ).toBe("android");
  });

  it("falls back to other without a navigator", () => {
    expect(detectDesktopPlatform(undefined)).toBe("other");
  });
});

// That the URL names an asset the release uploads is checked against the
// workflow itself, in scripts/test/desktop-release.test.mjs. Here: the page
// links only that URL, shows the file it downloads, and links no Windows
// build — the first public release is macOS-only.
describe("download links", () => {
  it("link only the macOS build and show the file it downloads", () => {
    stubNavigator({ userAgent: WINDOWS_UA, platform: "Win32" });
    renderSection();
    const downloads = screen.getAllByRole("link", { name: /Download for/ });
    expect(downloads).toHaveLength(1);
    expect(downloads[0]).toHaveAttribute("href", MAC_DOWNLOAD_URL);
    const file = MAC_DOWNLOAD_URL.slice(MAC_DOWNLOAD_URL.lastIndexOf("/") + 1);
    expect(downloads[0].closest("[data-platform]")!.textContent).toContain(file);
    // The iPhone and iPad app goes through the App Store, region-neutral.
    expect(
      screen.getByRole("link", { name: "Download on the App Store" }),
    ).toHaveAttribute("href", "https://apps.apple.com/app/id6842273939");
    expect(APP_STORE_URL).toBe("https://apps.apple.com/app/id6842273939");
    for (const a of screen.getAllByRole("link")) {
      expect(a.getAttribute("href") ?? "").not.toMatch(/\.exe$/);
    }
  });
});

describe("AppsSection", () => {
  function download() {
    return screen.getByRole("link", { name: "Download for macOS" });
  }
  function appStore() {
    return screen.getByRole("link", { name: "Download on the App Store" });
  }
  const ANDROID_NOTE = /no app for this phone yet/;

  it("fills the macOS download on a Mac, App Store beside it", () => {
    stubNavigator({ userAgent: MAC_UA, platform: "MacIntel" });
    renderSection();
    expect(download()).toHaveAttribute("href", MAC_DOWNLOAD_URL);
    expect(download().className).toContain("bg-primary");
    expect(appStore()).toHaveAttribute("href", APP_STORE_URL);
    expect(screen.queryByText(ANDROID_NOTE)).toBeNull();
  });

  it.each([
    ["Windows", { userAgent: WINDOWS_UA, platform: "Win32" }],
    ["Linux", { userAgent: LINUX_UA, platform: "Linux x86_64" }],
  ])("tells %s its version is coming, macOS outlined", (_label, probe) => {
    stubNavigator(probe);
    renderSection();
    const coming = screen.getByText("Windows and Linux");
    expect(coming.closest("[data-platform]")!.textContent).toContain("Coming");
    expect(download().className).not.toContain("bg-primary");
  });

  it.each([
    ["an iPhone", { userAgent: IPHONE_UA, platform: "iPhone" }],
    // iPadOS reports a Mac; touch gives it away.
    ["an iPad", { userAgent: MAC_UA, platform: "MacIntel", maxTouchPoints: 5 }],
  ])("hands %s the App Store and no .dmg", (_label, probe) => {
    stubNavigator(probe);
    renderSection();
    expect(appStore()).toHaveAttribute("href", APP_STORE_URL);
    expect(
      screen.queryByRole("link", { name: "Download for macOS" }),
    ).toBeNull();
    expect(screen.queryByText(ANDROID_NOTE)).toBeNull();
    // No syrup-filled button competes with the badge.
    expect(document.querySelector(".bg-primary")).toBeNull();
  });

  it("tells an Android phone there is no app yet, without a .dmg", () => {
    stubNavigator({ userAgent: ANDROID_UA, platform: "Linux armv81" });
    renderSection();
    expect(screen.getByText(ANDROID_NOTE)).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Download for macOS" }),
    ).toBeNull();
  });

  it("names the iPhone, iPad and Mac, never the Mac App Store", () => {
    const { container } = renderSection();
    expect(
      screen.getByRole("heading", { name: "On your Mac, iPhone and iPad" }),
    ).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/Mac App Store/);
    expect(appStore().closest("[data-platform]")).toHaveAttribute(
      "data-platform",
      "ios",
    );
  });

  it("links install notes to the docs site with a plain anchor", () => {
    renderSection();
    const notes = screen.getByRole("link", { name: /install notes/ });
    expect(DESKTOP_GUIDE_URL).toBe("https://wafflebase.io/docs/start/desktop");
    // No router around it, so this anchor did not come from `Link`, which
    // would route the docs into the SPA instead of the separate docs site.
    expect(notes.tagName).toBe("A");
    expect(notes).toHaveAttribute("href", "https://wafflebase.io/docs/start/desktop");
  });

  function guides() {
    const ios = screen.getByRole("link", { name: "iPhone and iPad guide →" });
    const mac = screen.getByRole("link", { name: "Mac install notes →" });
    return { ios, mac };
  }
  const SYRUP = "--wb-syrup-deep";

  it("links the iPhone and iPad guide to the docs site, after the Mac notes", () => {
    stubNavigator({ userAgent: MAC_UA, platform: "MacIntel" });
    renderSection();
    const { ios, mac } = guides();
    expect(IOS_GUIDE_URL).toBe("https://wafflebase.io/docs/start/ios");
    expect(ios.tagName).toBe("A");
    expect(ios).toHaveAttribute("href", "https://wafflebase.io/docs/start/ios");
    // Only the visitor's own guide carries the accent.
    expect(mac.className).toContain(SYRUP);
    expect(ios.className).not.toContain(SYRUP);
    expect(
      mac.compareDocumentPosition(ios) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it.each([
    ["an iPhone", { userAgent: IPHONE_UA, platform: "iPhone" }],
    ["an iPad", { userAgent: MAC_UA, platform: "MacIntel", maxTouchPoints: 5 }],
  ])("leads with the iPhone and iPad guide on %s", (_label, probe) => {
    stubNavigator(probe);
    renderSection();
    const { ios, mac } = guides();
    expect(ios.className).toContain(SYRUP);
    expect(mac.className).not.toContain(SYRUP);
    expect(
      ios.compareDocumentPosition(mac) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("accents neither guide on Android, where neither app runs", () => {
    stubNavigator({ userAgent: ANDROID_UA, platform: "Linux armv81" });
    renderSection();
    const { ios, mac } = guides();
    expect(ios.className).not.toContain(SYRUP);
    expect(mac.className).not.toContain(SYRUP);
  });

  it.each([
    ["the macOS app", true],
    ["the iOS app", { platform: "ios" }],
  ])("renders nothing inside %s", (_label, marker) => {
    (window as { __WAFFLEBASE_DESKTOP__?: unknown }).__WAFFLEBASE_DESKTOP__ = marker;
    const { container } = renderSection();
    expect(container).toBeEmptyDOMElement();
  });
});

describe("desktop entry points elsewhere on the page", () => {
  const hero = () =>
    render(
      <MemoryRouter>
        <HeroSection workspacePath={null} />
      </MemoryRouter>,
    );
  const footer = () =>
    render(
      <MemoryRouter>
        <Footer />
      </MemoryRouter>,
    );

  it("points the hero and footer at the apps section on a Mac", () => {
    stubNavigator({ userAgent: MAC_UA, platform: "MacIntel" });
    hero();
    expect(
      screen.getByRole("link", { name: "Also on Mac, iPhone and iPad →" }),
    ).toHaveAttribute("href", "/#apps");
    footer();
    expect(screen.getByRole("link", { name: "Apps" })).toHaveAttribute(
      "href",
      "/#apps",
    );
  });

  it.each([
    ["an iPhone", { userAgent: IPHONE_UA, platform: "iPhone" }],
    ["an iPad", { userAgent: MAC_UA, platform: "MacIntel", maxTouchPoints: 5 }],
  ])("points the hero at the iPhone and iPad app on %s", (_label, probe) => {
    stubNavigator(probe);
    hero();
    expect(
      screen.getByRole("link", { name: "Also on iPhone and iPad →" }),
    ).toHaveAttribute("href", "/#apps");
  });

  it.each([
    ["Android", { userAgent: ANDROID_UA, platform: "Linux armv81" }],
    ["Windows", { userAgent: WINDOWS_UA, platform: "Win32" }],
    ["Linux", { userAgent: LINUX_UA, platform: "Linux x86_64" }],
  ])("keeps the hero quiet on %s, which has no build yet", (_label, probe) => {
    stubNavigator(probe);
    hero();
    expect(screen.queryByRole("link", { name: /^Also on/ })).toBeNull();
  });

  it.each([
    ["the macOS app", { userAgent: MAC_UA, platform: "MacIntel" }, true],
    ["the iOS app", { userAgent: IPHONE_UA, platform: "iPhone" }, { platform: "ios" }],
  ])("drops both inside %s", (_label, probe, marker) => {
    stubNavigator(probe);
    (window as { __WAFFLEBASE_DESKTOP__?: unknown }).__WAFFLEBASE_DESKTOP__ = marker;
    hero();
    footer();
    expect(screen.queryByRole("link", { name: /^Also on/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Apps" })).toBeNull();
  });
});

// Before the first release that carries the app, `releases/latest/download/…`
// answers 404: a frontend deployed from main ahead of that release must not
// advertise the download.
describe("before a release carries the app", () => {
  it.each([
    ["0.6.18", false],
    ["0.6.19", true],
    ["v0.6.19", true],
    ["0.6.20-rc.1", true],
    ["0.7.0", true],
    ["1.0.0", true],
    ["0.5.99", false],
  ])("%s publishes downloads: %s", (version, expected) => {
    expect(desktopDownloadsPublished(version)).toBe(expected);
  });

  it("shows no section, hero link or footer entry", () => {
    appVersion.current = "0.6.18";
    stubNavigator({ userAgent: MAC_UA, platform: "MacIntel" });
    const { container } = render(
      <MemoryRouter>
        <HeroSection workspacePath={null} />
        <AppsSection />
        <Footer />
      </MemoryRouter>,
    );
    expect(container.querySelector("#apps")).toBeNull();
    expect(container.querySelector('a[href="/#apps"]')).toBeNull();
  });
});

// `#desktop` named this section before it became `#apps`; links to it are out
// in the world and must still land on it.
describe("the old #desktop fragment", () => {
  it("scrolls to the apps section", async () => {
    stubNavigator({ userAgent: MAC_UA, platform: "MacIntel" });
    renderSection();
    const apps = document.getElementById("apps")!;
    const scroll = vi.fn();
    apps.scrollIntoView = scroll;
    scrollToHashTarget("desktop");
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(scroll).toHaveBeenCalled();
  });

  it("does not resolve inherited keys such as #constructor", async () => {
    const getById = vi.spyOn(document, "getElementById");
    scrollToHashTarget("constructor");
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(getById).toHaveBeenCalledWith("constructor");
    getById.mockRestore();
  });
});
