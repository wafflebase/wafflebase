import type { ReactNode } from "react";

/**
 * The one-message body of a brand page that has nothing else to show: a
 * Fraunces headline, a line of Inter explaining it, and the way out. The
 * shape `/t/:id` uses for a template that is gone, shared so a missing page,
 * an invite that will not accept and a dead share link all read as the same
 * site. Render it inside `MarketingPage`, which supplies the nav (logo, sign
 * in) and the brand ground.
 */
export function BrandNotice({
  title,
  children,
  actions,
}: {
  title: string;
  /** The explanation: what happened, in a sentence. */
  children: ReactNode;
  /** `WbButton`s; the first is the recovery. */
  actions: ReactNode;
}) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-24 text-center">
      <h1
        className="m-0 font-display text-[28px] font-semibold tracking-[-0.02em] text-balance text-[color:var(--wb-ink)]"
        style={{ fontFeatureSettings: "'ss01' on, 'ss02' on" }}
      >
        {title}
      </h1>
      <p className="m-0 font-body text-[15px] leading-[1.55] text-pretty text-[color:var(--wb-sub)]">
        {children}
      </p>
      <div className="mt-3 flex flex-wrap items-center justify-center gap-3">
        {actions}
      </div>
    </div>
  );
}
