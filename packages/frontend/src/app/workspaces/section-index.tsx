import { useEffect, useState } from "react";

import { Toolbar } from "@/components/ui/toolbar";
import { toggleVariants } from "@/components/ui/toggle";
import { cn } from "@/lib/utils";
import { workspaceSettingsMessages } from "./settings.messages";

export type IndexedSection = { id: string; label: string };

/**
 * The section whose heading sits in the band just under the sticky index:
 * from the index's bottom edge to 40% down the viewport. The first section
 * in the band wins, and with none in it (scrolled through a long section)
 * the last one seen stays current.
 */
function useActiveSection(ids: string[]): string | undefined {
  const [active, setActive] = useState<string | undefined>(ids[0]);
  const key = ids.join(" ");

  useEffect(() => {
    // jsdom and very old browsers: the index still works as plain links.
    if (typeof IntersectionObserver === "undefined") return;
    const list = key.split(" ");
    const inBand = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) inBand.add(entry.target.id);
          else inBand.delete(entry.target.id);
        }
        const first = list.find((id) => inBand.has(id));
        if (first) setActive(first);
      },
      // 64px clears the index on any pointer (57px at its coarse height).
      { rootMargin: "-64px 0px -60% 0px" },
    );
    for (const id of list) {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [key]);

  return active;
}

/**
 * The workspace settings' section index: a strip pinned to the top of the
 * page that names every section and marks the one being read. On a phone
 * it scrolls sideways, fading whichever edge has more past it (`Toolbar`),
 * and keeps the current item in view as the page scrolls.
 *
 * Plain `#id` links, so each is a real anchor (open in a new tab, copy the
 * link) and the page's hash effect scrolls deep links. Sections carry
 * `scroll-mt-16` to land below the strip.
 */
export function SectionIndex({ sections }: { sections: IndexedSection[] }) {
  const active = useActiveSection(sections.map((s) => s.id));
  const [strip, setStrip] = useState<HTMLDivElement | null>(null);

  // Scroll the strip, never the page: `scrollIntoView` would also move the
  // page's own scroller, fighting the scroll that changed `active`.
  useEffect(() => {
    const item = strip?.querySelector<HTMLElement>("[aria-current]");
    if (!strip || !item) return;
    const pad = 24; // The faded edge.
    const left = item.offsetLeft - pad;
    const right = item.offsetLeft + item.offsetWidth + pad - strip.clientWidth;
    if (strip.scrollLeft > left) strip.scrollLeft = left;
    else if (strip.scrollLeft < right) strip.scrollLeft = right;
  }, [strip, active]);

  return (
    <nav
      aria-label={workspaceSettingsMessages().indexLabel}
      // Outside the sections' measure and flush with the pane's edges, so
      // it pins as one bar across the page rather than a floating chip row
      // or a rule that stops short of the right edge.
      className="sticky top-0 z-10 border-b bg-background"
    >
      <Toolbar
        ref={setStrip}
        className="gap-1 border-b-0 px-4 py-1.5 lg:px-6 pointer-coarse:gap-1"
      >
        {sections.map(({ id, label }) => {
          const current = id === active;
          return (
            <a
              key={id}
              href={`#${id}`}
              aria-current={current ? "location" : undefined}
              className={cn(
                toggleVariants({ size: "sm" }),
                "shrink-0 px-2.5",
                current &&
                  "bg-selected text-selected-foreground hover:bg-selected hover:text-selected-foreground",
              )}
            >
              {label}
            </a>
          );
        })}
      </Toolbar>
    </nav>
  );
}
