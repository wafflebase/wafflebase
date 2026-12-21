import { Check, Contrast, X } from "lucide-react";
import type { ReactNode } from "react";
import { RulerBackdrop } from "../primitives/ruler-backdrop";
import { compareMessages } from "./compare.messages";
import { LAST_CHECKED, type Verdict } from "./compare-data";

const DISPLAY_FEATURES = { fontFeatureSettings: "'ss01' on, 'ss02' on" };

/**
 * The page head every comparison page shares: the question as the title,
 * one sentence of framing, and the date the claims were last checked. No
 * eyebrow (DESIGN.md); the ruler backdrop ties it to the landing page hero.
 */
export function CompareHeader({
  title,
  sub,
}: {
  title: string;
  sub: string;
}) {
  const t = compareMessages();
  return (
    <header className="relative overflow-hidden">
      <RulerBackdrop />
      <div className="relative z-10 mx-auto max-w-[1040px] px-6 pt-16 pb-10 md:px-8 md:pt-24 md:pb-14">
        <h1
          className="m-0 font-display text-[clamp(36px,5.2vw,58px)] font-semibold leading-[1.06] tracking-[-0.022em] text-balance text-[color:var(--wb-ink)]"
          style={DISPLAY_FEATURES}
        >
          {title}
        </h1>
        <p className="mt-5 mb-0 max-w-[62ch] text-[clamp(16px,1.3vw,18px)] leading-[1.6] text-pretty text-[color:var(--wb-sub)]">
          {sub}
        </p>
        <p className="mt-6 mb-0 text-[13px] text-[color:var(--wb-sub)]">
          <time dateTime={LAST_CHECKED}>{t.lastChecked}</time>
        </p>
      </div>
    </header>
  );
}

/** A section title inside a comparison page, on the shared display face. */
export function CompareHeading({
  id,
  children,
}: {
  id: string;
  children: ReactNode;
}) {
  return (
    <h2
      id={id}
      className="m-0 mb-6 font-display text-[clamp(24px,2.6vw,32px)] font-semibold leading-[1.15] tracking-[-0.01em] text-[color:var(--wb-ink)]"
      style={DISPLAY_FEATURES}
    >
      {children}
    </h2>
  );
}

const MARKS: Record<Exclude<Verdict, "info">, ReactNode> = {
  yes: (
    <Check
      aria-hidden="true"
      strokeWidth={2.5}
      className="size-4 shrink-0 text-[color:var(--wb-leaf)]"
    />
  ),
  partial: (
    <Contrast
      aria-hidden="true"
      strokeWidth={2.25}
      className="size-4 shrink-0 text-[color:var(--wb-syrup)]"
    />
  ),
  no: (
    <X
      aria-hidden="true"
      strokeWidth={2.5}
      className="size-4 shrink-0 text-[color:var(--wb-berry)]"
    />
  ),
};

/**
 * One cell's answer: a drawn mark and the word (so color is never the only
 * signal), then the note that qualifies it. An `info` cell has no verdict,
 * only the note (prices and licenses do not reduce to yes or no).
 *
 * `label` names the product on a phone, where the table restacks and the
 * header row is hidden; it shares a line with the verdict to keep each
 * stacked answer short, and disappears where the real header shows.
 */
export function VerdictCell({
  label,
  verdict,
  note,
  ours = true,
}: {
  label: string;
  /** Syrup marks Wafflebase's own label; a competitor's stays ink. */
  ours?: boolean;
  verdict: Verdict;
  note: string;
}) {
  const t = compareMessages();
  return (
    <>
      <span
        className={`mb-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 max-md:mb-1.5 ${verdict === "info" ? "md:hidden" : ""}`}
      >
        <span
          className={`text-[13px] font-semibold md:hidden ${ours ? "text-[color:var(--wb-syrup-deep)]" : "text-[color:var(--wb-ink)]"}`}
        >
          {label}
        </span>
        {verdict !== "info" && (
          <span
            data-verdict={verdict}
            className="flex items-center gap-1.5 text-[14px] font-semibold text-[color:var(--wb-ink)]"
          >
            {MARKS[verdict]}
            {t.verdict[verdict]}
          </span>
        )}
      </span>
      <span className="block text-[14px] leading-[1.5] text-pretty text-[color:var(--wb-sub)]">
        {note}
      </span>
    </>
  );
}
