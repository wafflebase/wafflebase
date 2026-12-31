import { useEffect, useRef, useState, type RefObject } from "react";
import { Link } from "react-router-dom";
import { resolveShareLink } from "@/api/share-links";
import { useTheme } from "@/components/theme-provider";
import { cn } from "@/lib/utils";
import { scrollToHashTarget } from "./hash-scroll";
import { SectionHead } from "./primitives/section-head";
import { WbButton } from "./primitives/wb-button";
import { homeMessages } from "./messages";

const DEMO_SHEET_TOKEN =
  import.meta.env.VITE_DEMO_SHARED_TOKEN ??
  "bed3dbe8-bdce-46ef-a76e-65fd67178cde";

const DEMO_DOC_TOKEN =
  import.meta.env.VITE_DEMO_DOC_SHARED_TOKEN ??
  "08fe575d-c5c0-451f-9b00-37d1833f68cc";

const DEMO_SLIDES_TOKEN =
  import.meta.env.VITE_DEMO_SLIDES_SHARED_TOKEN ??
  "bf4e92f1-f289-43dd-be1b-8a47c14f0e7a";

type Tab = "sheet" | "doc" | "slides";

const TAB_ORDER: Tab[] = ["sheet", "doc", "slides"];

const TAB_TOKEN: Record<Tab, string> = {
  sheet: DEMO_SHEET_TOKEN,
  doc: DEMO_DOC_TOKEN,
  slides: DEMO_SLIDES_TOKEN,
};

type Availability = "checking" | "available" | "unavailable";

/**
 * Whether the demo documents exist on this deployment.
 *
 * The default tokens name documents on wafflebase.io, so on a self-hosted
 * install — or wherever a `VITE_DEMO_*` token went stale — every pane would
 * open on "Share link not found" inside the brand frame. All three are checked
 * up front, and any failure hides the section: a demo with a broken pane is
 * not a demo, and a transient failure costs a section of a marketing page,
 * not anything the visitor was doing.
 */
function useDemoAvailability(): Availability {
  const [availability, setAvailability] = useState<Availability>("checking");
  useEffect(() => {
    let cancelled = false;
    Promise.all(
      [DEMO_SHEET_TOKEN, DEMO_DOC_TOKEN, DEMO_SLIDES_TOKEN].map((token) =>
        resolveShareLink(token),
      ),
    ).then(
      () => {
        if (!cancelled) setAvailability("available");
      },
      () => {
        if (!cancelled) setAvailability("unavailable");
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);
  return availability;
}

/**
 * The live demo, collapsed only once its documents are known not to resolve.
 *
 * It renders while checking on purpose. The section sits right under the
 * hero, so waiting for the check before rendering made every later section
 * jump down on the deployment where the documents exist — every visit to
 * wafflebase.io. A deployment without them collapses the section once
 * instead, which is the case that can afford the shift.
 */
export function DemoSection() {
  const availability = useDemoAvailability();
  // Collapsing moves every later section up, after the page may already have
  // scrolled to one of them (`/#features`); go to where it is now.
  useEffect(() => {
    if (availability !== "unavailable" || !window.location.hash) return;
    scrollToHashTarget(window.location.hash.slice(1));
  }, [availability]);
  if (availability === "unavailable") return null;
  return <LiveDemo canCopy={availability === "available"} />;
}

/**
 * `canCopy` holds "Copy to my workspace" back until the demo documents are
 * known to resolve: the frame renders while checking, but copying a document
 * that does not exist would only end on an error page.
 */
function LiveDemo({ canCopy }: { canCopy: boolean }) {
  const { resolvedTheme } = useTheme();
  const sheetIframeRef = useRef<HTMLIFrameElement>(null);
  const docIframeRef = useRef<HTMLIFrameElement>(null);
  const slidesIframeRef = useRef<HTMLIFrameElement>(null);
  const [tab, setTab] = useState<Tab>("sheet");
  const [docMounted, setDocMounted] = useState(false);
  const [slidesMounted, setSlidesMounted] = useState(false);
  const [sheetState, setSheetState] = useState<"loading" | "loaded" | "error">(
    "loading",
  );
  const [docState, setDocState] = useState<"loading" | "loaded" | "error">(
    "loading",
  );
  const [slidesState, setSlidesState] = useState<
    "loading" | "loaded" | "error"
  >("loading");

  // Lock the iframe URLs to the initial theme so subsequent theme changes
  // don't mutate the `src` prop and trigger a full reload — theme updates
  // flow through postMessage instead (see effect below).
  const [sheetUrl] = useState(
    () =>
      `${window.location.origin}/shared/${DEMO_SHEET_TOKEN}?theme=${resolvedTheme}`,
  );
  const [docUrl] = useState(
    () =>
      `${window.location.origin}/shared/${DEMO_DOC_TOKEN}?theme=${resolvedTheme}`,
  );
  const [slidesUrl] = useState(
    () =>
      `${window.location.origin}/shared/${DEMO_SLIDES_TOKEN}?theme=${resolvedTheme}`,
  );

  // Mount the doc / slides iframes lazily, on first activation of their
  // tab, so the initial pageload only fetches the sheet iframe.
  useEffect(() => {
    if (tab === "doc") setDocMounted(true);
    if (tab === "slides") setSlidesMounted(true);
  }, [tab]);

  // Forward theme changes to live iframes via postMessage so they update
  // without reloading.
  useEffect(() => {
    postTheme(sheetIframeRef, sheetState === "loaded", resolvedTheme);
    postTheme(docIframeRef, docState === "loaded", resolvedTheme);
    postTheme(slidesIframeRef, slidesState === "loaded", resolvedTheme);
  }, [resolvedTheme, sheetState, docState, slidesState]);

  const handleTabKey = (e: React.KeyboardEvent, key: Tab) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const idx = TAB_ORDER.indexOf(key);
    const next =
      e.key === "ArrowRight"
        ? TAB_ORDER[(idx + 1) % TAB_ORDER.length]
        : TAB_ORDER[(idx - 1 + TAB_ORDER.length) % TAB_ORDER.length];
    setTab(next);
    document.getElementById(`demo-tab-${next}`)?.focus();
  };
  const t = homeMessages().demo;

  return (
    <section
      id="demo"
      className="bg-[color:var(--wb-bg)] py-16 md:py-20 px-6 md:px-8"
    >
      <div className="max-w-[1200px] mx-auto">
        <SectionHead
          title={t.title}
          sub={t.sub}
        />

        <div
          className="max-w-[960px] mx-auto rounded-[18px] border border-[color:var(--wb-rule)] bg-[color:var(--wb-paper)] overflow-hidden"
          style={{
            boxShadow:
              "0 30px 60px -30px color-mix(in srgb, var(--wb-syrup-deep) 22%, transparent)",
          }}
        >
          {/* Tab bar */}
          <div
            role="tablist"
            aria-label={t.tablist}
            className="flex items-center gap-1 px-2 pt-2 border-b border-[color:var(--wb-rule)]"
            style={{
              background:
                "color-mix(in srgb, var(--wb-rule) 20%, var(--wb-paper))",
            }}
          >
            <DemoTab
              active={tab === "sheet"}
              onClick={() => setTab("sheet")}
              onKeyDown={(e) => handleTabKey(e, "sheet")}
              icon={<SheetIcon />}
              label={t.tabs.sheet.label}
              shortLabel={t.tabs.sheet.shortLabel}
              tabId="demo-tab-sheet"
              panelId="demo-panel-sheet"
            />
            <DemoTab
              active={tab === "doc"}
              onClick={() => setTab("doc")}
              onKeyDown={(e) => handleTabKey(e, "doc")}
              icon={<DocIcon />}
              label={t.tabs.doc.label}
              shortLabel={t.tabs.doc.shortLabel}
              tabId="demo-tab-doc"
              panelId="demo-panel-doc"
            />
            <DemoTab
              active={tab === "slides"}
              onClick={() => setTab("slides")}
              onKeyDown={(e) => handleTabKey(e, "slides")}
              icon={<SlidesIcon />}
              label={t.tabs.slides.label}
              shortLabel={t.tabs.slides.shortLabel}
              tabId="demo-tab-slides"
              panelId="demo-panel-slides"
            />
            <span className="flex-1" />
          </div>

          {/* Tab body — both iframes stay mounted once activated, so tab
              switching never reloads. */}
          <div className="relative w-full aspect-[4/3] md:aspect-video">
            <DemoFrame
              visible={tab === "sheet"}
              iframeRef={sheetIframeRef}
              src={sheetUrl}
              title={t.frames.sheet}
              state={sheetState}
              panelId="demo-panel-sheet"
              tabId="demo-tab-sheet"
              onLoad={() => setSheetState("loaded")}
              onError={() => setSheetState("error")}
            />
            {docMounted && (
              <DemoFrame
                visible={tab === "doc"}
                iframeRef={docIframeRef}
                src={docUrl}
                title={t.frames.doc}
                state={docState}
                panelId="demo-panel-doc"
                tabId="demo-tab-doc"
                onLoad={() => setDocState("loaded")}
                onError={() => setDocState("error")}
              />
            )}
            {slidesMounted && (
              <DemoFrame
                visible={tab === "slides"}
                iframeRef={slidesIframeRef}
                src={slidesUrl}
                title={t.frames.slides}
                state={slidesState}
                panelId="demo-panel-slides"
                tabId="demo-tab-slides"
                onLoad={() => setSlidesState("loaded")}
                onError={() => setSlidesState("error")}
              />
            )}
          </div>

          {/* Footer */}
          <div
            className="flex justify-between items-center px-4 md:px-5 py-3 border-t border-[color:var(--wb-rule)] font-code text-[12px] text-[color:var(--wb-sub)]"
            style={{
              background:
                "color-mix(in srgb, var(--wb-rule) 20%, var(--wb-paper))",
            }}
          >
            <span className="truncate pr-3">
              {t.tips[tab]}
            </span>
            <span className="shrink-0">{`wafflebase@${__APP_VERSION__}`}</span>
          </div>
        </div>

        {/* Ghost, not primary: the hero owns the page's one filled call to
            action. Copies the active tab's document; a signed-out visitor
            signs in first and comes back through returnTo. */}
        {canCopy && (
          <div className="max-w-[960px] mx-auto mt-5 flex flex-col sm:flex-row items-center justify-center gap-2 sm:gap-3 text-center">
            <WbButton asChild variant="ghost">
              <Link
                to={`/demo/copy?token=${encodeURIComponent(TAB_TOKEN[tab])}`}
              >
                {t.copy}
              </Link>
            </WbButton>
            <span className="font-body text-[13.5px] text-[color:var(--wb-sub)]">
              {t.copyHint}
            </span>
          </div>
        )}
      </div>
    </section>
  );
}

function postTheme(
  ref: RefObject<HTMLIFrameElement | null>,
  loaded: boolean,
  theme: string,
) {
  if (!loaded || !ref.current?.contentWindow) return;
  ref.current.contentWindow.postMessage(
    { type: "theme-change", theme },
    window.location.origin,
  );
}

type DemoFrameProps = {
  visible: boolean;
  iframeRef: RefObject<HTMLIFrameElement | null>;
  src: string;
  title: string;
  state: "loading" | "loaded" | "error";
  panelId: string;
  tabId: string;
  onLoad: () => void;
  onError: () => void;
};

function DemoFrame({
  visible,
  iframeRef,
  src,
  title,
  state,
  panelId,
  tabId,
  onLoad,
  onError,
}: DemoFrameProps) {
  return (
    <div
      role="tabpanel"
      id={panelId}
      aria-labelledby={tabId}
      hidden={!visible}
      className="absolute inset-0"
      style={{ display: visible ? "block" : "none" }}
    >
      {state === "loading" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[color:var(--wb-paper)] gap-3">
          <div className="size-6 border-2 border-[color:var(--wb-rule)] border-t-[color:var(--wb-syrup)] rounded-full animate-spin" />
          <div className="text-[color:var(--wb-sub)] text-sm">
            {homeMessages().demo.loading}
          </div>
        </div>
      )}
      {state === "error" ? (
        <div className="absolute inset-0 flex items-center justify-center bg-[color:var(--wb-paper)] text-[color:var(--wb-sub)] text-sm">
          {homeMessages().demo.unavailable}
        </div>
      ) : (
        <iframe
          ref={iframeRef}
          src={src}
          title={title}
          className="w-full h-full border-0"
          loading="lazy"
          allow="clipboard-read; clipboard-write"
          onLoad={onLoad}
          onError={onError}
        />
      )}
    </div>
  );
}

type DemoTabProps = {
  active: boolean;
  onClick: () => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
  icon: React.ReactNode;
  label: string;
  /** Narrow-viewport label — the full one wraps to two lines on phones. */
  shortLabel: string;
  tabId: string;
  panelId: string;
};

function DemoTab({
  active,
  onClick,
  onKeyDown,
  icon,
  label,
  shortLabel,
  tabId,
  panelId,
}: DemoTabProps) {
  return (
    <button
      type="button"
      role="tab"
      id={tabId}
      aria-selected={active}
      aria-controls={panelId}
      tabIndex={active ? 0 : -1}
      onClick={onClick}
      onKeyDown={onKeyDown}
      className={cn(
        "inline-flex items-center gap-1.5 sm:gap-2 whitespace-nowrap px-2.5 sm:px-3.5 pt-2.5 pb-3 -mb-px font-body text-[13.5px] font-medium border-b-2 rounded-t-lg cursor-pointer transition-colors",
        active
          ? "text-[color:var(--wb-ink)] bg-[color:var(--wb-paper)] border-[color:var(--wb-syrup)]"
          : "text-[color:var(--wb-sub)] bg-transparent border-transparent hover:text-[color:var(--wb-ink)]",
      )}
    >
      {icon}
      <span className="sm:hidden">{shortLabel}</span>
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

function SheetIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
      <rect
        x="1"
        y="1"
        width="12"
        height="12"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      <path
        d="M1 5h12M1 9h12M5 1v12M9 1v12"
        stroke="currentColor"
        strokeWidth="1"
        opacity="0.6"
      />
    </svg>
  );
}

function DocIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
      <rect
        x="2"
        y="1"
        width="10"
        height="12"
        rx="1.5"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      <path
        d="M4 4h6M4 7h6M4 10h4"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function SlidesIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
      <rect
        x="1"
        y="2"
        width="12"
        height="9"
        rx="1.5"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      <path
        d="M5.5 5.5l3 1.5-3 1.5z"
        fill="currentColor"
        opacity="0.7"
      />
    </svg>
  );
}
