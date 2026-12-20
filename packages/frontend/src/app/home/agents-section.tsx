import { SectionHead } from "./primitives/section-head";
import { WbButton } from "./primitives/wb-button";
import { CONNECT_AGENT_PATH } from "./hero-section";
import { homeSectionsMessages } from "./sections.messages";

/** The connector's listing in Claude's directory. ChatGPT's is in review. */
const CLAUDE_DIRECTORY_URL = "https://claude.ai/directory/wafflebase";

type AgentsMessages = ReturnType<typeof homeSectionsMessages>["agents"];
type ExampleId = keyof AgentsMessages["examples"];
type PointId = keyof AgentsMessages["points"];

/** One request per editor the MCP tools can finish: doc, sheet, deck. */
const EXAMPLES: ExampleId[] = ["plan", "budget", "deck"];

const POINTS: PointId[] = ["scope", "live", "labeled"];

/**
 * Clients with a setup path in the connect guide. Product names, set as
 * plain text: no third-party marks are shipped. Cursor connects as a
 * remote MCP client, which the guide's last section covers.
 */
const CLIENTS = ["Claude", "ChatGPT", "Claude Code", "Cursor"] as const;

/**
 * The remote MCP connector: an AI assistant signs in to one workspace and
 * builds documents the team edits alongside it. It leads with the clients
 * that connect, then what you get back, then how the agent is kept in check.
 * Only what ships — Claude's directory listing is live, so it gets the
 * direct link; every client is set up through the connect guide.
 */
export function AgentsSection() {
  const t = homeSectionsMessages().agents;
  return (
    <section
      id="agents"
      aria-labelledby="agents-title"
      className="bg-[color:var(--wb-bg)] py-16 md:py-20 px-6 md:px-8"
    >
      <div className="max-w-[1200px] mx-auto">
        <SectionHead
          title={t.title}
          titleId="agents-title"
          sub={t.sub}
          className="mb-8 md:mb-10"
        />

        {/* Names, not logos: each one opens the guide that sets it up. */}
        <div className="mb-12 md:mb-14 flex flex-col items-center gap-3 sm:flex-row sm:justify-center sm:gap-5">
          <span
            id="agents-clients"
            className="font-body text-[14px] text-[color:var(--wb-sub)]"
          >
            {t.worksWith}
          </span>
          <ul
            aria-labelledby="agents-clients"
            className="flex flex-wrap justify-center gap-2 list-none m-0 p-0"
          >
            {CLIENTS.map((name) => (
              <li key={name}>
                <ClientLink>{name}</ClientLink>
              </li>
            ))}
            <li>
              <ClientLink quiet>{t.anyClient}</ClientLink>
            </li>
          </ul>
        </div>

        {/* Each is a request and the document it comes back as. */}
        <ul
          aria-label={t.examplesLabel}
          className="grid grid-cols-1 md:grid-cols-3 gap-5 md:gap-6 mb-10 md:mb-12 list-none m-0 p-0"
        >
          {EXAMPLES.map((id) => (
            <li
              key={id}
              className="bg-[color:var(--wb-paper)] border border-[color:var(--wb-rule)] rounded-xl p-6 md:p-7"
              style={{
                boxShadow:
                  "0 1px 0 rgba(42,30,18,0.04), 0 12px 28px -16px rgba(42,30,18,0.18)",
              }}
            >
              <h3 className="font-body font-semibold text-[19px] leading-[1.3] text-[color:var(--wb-ink)] m-0 mb-2 text-pretty">
                {t.examples[id].prompt}
              </h3>
              <p className="font-body text-[14.5px] leading-[1.55] text-[color:var(--wb-sub)] m-0 text-pretty">
                {t.examples[id].result}
              </p>
            </li>
          ))}
        </ul>

        {/* A ruled list, one row of three. */}
        <ul
          aria-label={t.pointsLabel}
          className="grid grid-cols-1 md:grid-cols-3 md:gap-x-10 list-none m-0 p-0 border-b border-[color:var(--wb-rule)]"
        >
          {POINTS.map((id) => (
            <li
              key={id}
              className="border-t border-[color:var(--wb-rule)] py-4"
            >
              <span className="block font-body font-semibold text-[15px] text-[color:var(--wb-ink)]">
                {t.points[id].title}
              </span>
              <span className="block font-body text-[14px] leading-[1.5] text-[color:var(--wb-sub)] mt-1 text-pretty">
                {t.points[id].description}
              </span>
            </li>
          ))}
        </ul>

        {/* One column of equal pills on a phone, as in the hero. */}
        <div className="mt-10 md:mt-12 flex w-full flex-col items-center gap-3 sm:flex-row sm:justify-center">
          <WbButton
            asChild
            variant="primary"
            size="lg"
            className="w-full max-w-[320px] sm:w-auto"
          >
            <a
              href={CLAUDE_DIRECTORY_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t.addToClaude}
            </a>
          </WbButton>
          <WbButton
            asChild
            variant="ghost"
            size="lg"
            className="w-full max-w-[320px] sm:w-auto"
          >
            <a href="/docs/agents/">{t.learnMore}</a>
          </WbButton>
        </div>
      </div>
    </section>
  );
}

function ClientLink({
  quiet = false,
  children,
}: {
  quiet?: boolean;
  children: string;
}) {
  return (
    <a
      href={CONNECT_AGENT_PATH}
      className={
        quiet
          ? "inline-flex items-center rounded-full px-3.5 py-1.5 font-body text-[14px] text-[color:var(--wb-sub)] no-underline underline-offset-2 hover:text-[color:var(--wb-ink)] hover:underline transition-colors focus-ring"
          : "inline-flex items-center rounded-full border border-[color:var(--wb-rule)] bg-[color:var(--wb-paper)] px-3.5 py-1.5 font-body text-[14px] font-semibold text-[color:var(--wb-ink)] no-underline transition-colors hover:border-[color:var(--wb-syrup)] hover:text-[color:var(--wb-syrup-deep)] focus-ring"
      }
    >
      {children}
    </a>
  );
}
