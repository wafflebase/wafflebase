import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { chatShots, type ChatScene } from "@/assets/home/shots";
import { cn } from "@/lib/utils";
import { SectionHead } from "./primitives/section-head";
import { Shot } from "./primitives/shot";

type Scene = {
  key: ChatScene;
  label: string;
  /** Narrow-viewport label, so all three tabs fit a phone without wrapping. */
  shortLabel: string;
  alt: string;
  caption: string;
};

const SCENES: Scene[] = [
  {
    key: "beside",
    label: "Beside the document",
    shortLabel: "Document",
    alt: "A Wafflebase spreadsheet with a cell range selected and the chat panel docked on the right, where teammates discuss that range in a thread.",
    caption:
      "Send a selected range to a channel. Its card opens the sheet at that range, with the conversation docked beside it.",
  },
  {
    key: "channel",
    label: "In the channel",
    shortLabel: "Channel",
    alt: "The #q4-planning channel: a message carries a document card that names the range it points to, with reactions under it, a thread open on the right and teammates' presence dots.",
    caption:
      "A shared document arrives as a card that names the range or slide it points to, with reactions and threads around it.",
  },
  {
    key: "bot",
    label: "With a bot",
    shortLabel: "Bot",
    alt: "A thread where a teammate mentions a bot to summarize Q4 variance, and the bot, marked with a Bot badge, replies with a document card.",
    caption:
      "Mention a bot connected to your Claude Code session. The session does the work and the bot replies in the thread.",
  },
];

type Specific = {
  title: string;
  description: string;
  href: string;
};

const SPECIFICS: Specific[] = [
  {
    title: "Channels, threads and mentions",
    description:
      "Public and private channels, direct messages, threads, @mentions and reactions",
    href: "/docs/collaborate/chat",
  },
  {
    title: "Files become documents",
    description:
      "A file dropped into a conversation is saved to the workspace, and the channel's Files list shows every document shared in it",
    href: "/docs/collaborate/chat#share-a-file",
  },
  {
    title: "See where a document is discussed",
    description:
      "The documents list names the channel a document was shared in, and opens it with that conversation beside it",
    href: "/docs/collaborate/chat-and-documents#open-a-document-from-the-channel-discussing-it",
  },
  {
    title: "Know which document someone is in",
    description:
      "A profile card shows the document a teammate has open, one click away. Anyone can turn it off for themselves",
    href: "/docs/collaborate/chat-catch-up#see-who-is-active",
  },
  {
    title: "Jump anywhere, search every conversation",
    description:
      "⌘K or Ctrl+K jumps to any channel or person, and searches the messages in every conversation you're in",
    href: "/docs/collaborate/chat-catch-up#search-messages",
  },
  {
    title: "Keyboard-first catch-up",
    description:
      "Step through unread channels, mark them read, and reply, react or edit without leaving the keyboard",
    href: "/docs/collaborate/chat-reference",
  },
];

const tabId = (key: ChatScene) => `chat-tab-${key}`;
const panelId = (key: ChatScene) => `chat-panel-${key}`;

export function ChatSection() {
  const [active, setActive] = useState<ChatScene>("beside");
  const scrollers = useRef<Partial<Record<ChatScene, HTMLDivElement | null>>>(
    {},
  );

  // On a phone the capture pans inside the frame. Open it at the right edge,
  // where the conversation is, rather than on the workspace sidebar.
  // Only a frame that actually pans is a tab stop; from md up the capture
  // fits and a focusable region would be a dead stop.
  const [pans, setPans] = useState(false);
  useEffect(() => {
    const el = scrollers.current[active];
    if (!el) return;
    // Re-measured on resize too: a frame that becomes pannable (rotating to
    // portrait, narrowing a window) also opens at the conversation.
    let wasPanning = false;
    const measure = () => {
      const panning = el.scrollWidth > el.clientWidth;
      if (panning && !wasPanning) el.scrollLeft = el.scrollWidth;
      wasPanning = panning;
      setPans(panning);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [active]);

  const handleTabKey = (e: KeyboardEvent, key: ChatScene) => {
    const idx = SCENES.findIndex((s) => s.key === key);
    let next: number;
    if (e.key === "ArrowRight") next = (idx + 1) % SCENES.length;
    else if (e.key === "ArrowLeft")
      next = (idx - 1 + SCENES.length) % SCENES.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = SCENES.length - 1;
    else return;
    e.preventDefault();
    const nextKey = SCENES[next].key;
    setActive(nextKey);
    document.getElementById(tabId(nextKey))?.focus();
  };

  return (
    <section
      id="chat"
      aria-labelledby="chat-title"
      className="bg-[color:var(--wb-bg)] py-16 md:py-20 px-6 md:px-8"
    >
      <div className="max-w-[1200px] mx-auto">
        <SectionHead
          title="Talk about the work where the work is"
          titleId="chat-title"
          sub="A message can point at a cell range, a paragraph or a slide, and it opens the document right there with the conversation beside it."
        />

        {/* The demo section's frame: same panel, tab bar and syrup shadow,
            so the two read as one family. Screenshots, not a live app. */}
        <div
          className="max-w-[960px] mx-auto rounded-[18px] border border-[color:var(--wb-rule)] bg-[color:var(--wb-paper)] overflow-hidden mb-10 md:mb-12"
          style={{
            boxShadow:
              "0 30px 60px -30px color-mix(in srgb, var(--wb-syrup-deep) 22%, transparent)",
          }}
        >
          <div
            role="tablist"
            aria-label="Chat in Wafflebase"
            className="flex items-center gap-1 px-2 pt-2 border-b border-[color:var(--wb-rule)] overflow-x-auto snap-x [scrollbar-width:none]"
            style={{
              background:
                "color-mix(in srgb, var(--wb-rule) 20%, var(--wb-paper))",
            }}
          >
            {SCENES.map((scene) => {
              const selected = scene.key === active;
              return (
                <button
                  key={scene.key}
                  type="button"
                  role="tab"
                  id={tabId(scene.key)}
                  aria-selected={selected}
                  aria-controls={panelId(scene.key)}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActive(scene.key)}
                  onKeyDown={(e) => handleTabKey(e, scene.key)}
                  className={cn(
                    "focus-ring shrink-0 snap-start whitespace-nowrap px-3 sm:px-3.5 pt-2.5 pb-3 -mb-px font-body text-[13.5px] font-medium border-b-2 rounded-t-lg cursor-pointer transition-colors",
                    selected
                      ? "text-[color:var(--wb-ink)] bg-[color:var(--wb-paper)] border-[color:var(--wb-syrup)]"
                      : "text-[color:var(--wb-sub)] bg-transparent border-transparent hover:text-[color:var(--wb-ink)]",
                  )}
                >
                  <span className="sm:hidden">{scene.shortLabel}</span>
                  <span className="hidden sm:inline">{scene.label}</span>
                </button>
              );
            })}
          </div>

          {SCENES.map((scene) => (
            <figure
              key={scene.key}
              role="tabpanel"
              id={panelId(scene.key)}
              aria-labelledby={tabId(scene.key)}
              hidden={scene.key !== active}
              className="m-0"
            >
              {/* Below md the 1280px capture would shrink past legibility, so
                  it keeps a readable width and pans inside the frame. */}
              <div
                ref={(el) => {
                  scrollers.current[scene.key] = el;
                }}
                role={pans ? "region" : undefined}
                tabIndex={pans ? 0 : undefined}
                aria-label={
                  pans ? `${scene.label} screenshot, scrolls sideways` : undefined
                }
                className="overflow-x-auto md:overflow-visible focus-ring"
              >
                <Shot
                  shot={chatShots[scene.key]}
                  alt={scene.alt}
                  sizes="(min-width: 1008px) 960px, (min-width: 768px) calc(100vw - 48px), 720px"
                  className="min-w-[720px] md:min-w-0"
                />
              </div>
              <figcaption
                className="px-4 md:px-5 py-3 border-t border-[color:var(--wb-rule)] font-body text-[14px] leading-[1.5] text-[color:var(--wb-sub)] text-pretty"
                style={{
                  background:
                    "color-mix(in srgb, var(--wb-rule) 20%, var(--wb-paper))",
                }}
              >
                {scene.caption}
              </figcaption>
            </figure>
          ))}
        </div>

        {/* Shipped specifics — the Features section's ruled list. */}
        <ul className="grid grid-cols-1 md:grid-cols-2 md:gap-x-10 list-none m-0 p-0 border-b border-[color:var(--wb-rule)]">
          {SPECIFICS.map(({ title, description, href }) => (
            <li key={title} className="border-t border-[color:var(--wb-rule)]">
              <a
                href={href}
                className="group flex items-baseline justify-between gap-4 py-4 no-underline focus-ring"
              >
                <span className="min-w-0">
                  <span className="block font-body font-semibold text-[15px] text-[color:var(--wb-ink)] transition-colors group-hover:text-[color:var(--wb-syrup-deep)]">
                    {title}
                  </span>
                  <span className="block font-body text-[14px] leading-[1.5] text-[color:var(--wb-sub)] mt-1 text-pretty">
                    {description}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className="shrink-0 text-[color:var(--wb-sub)] transition-colors group-hover:text-[color:var(--wb-syrup-deep)]"
                >
                  →
                </span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
