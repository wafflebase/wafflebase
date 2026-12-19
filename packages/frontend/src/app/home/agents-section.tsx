import { SectionHead } from "./primitives/section-head";
import { WbButton } from "./primitives/wb-button";
import { homeSectionsMessages } from "./sections.messages";

/** The connector's listing in Claude's directory. ChatGPT's is in review. */
const CLAUDE_DIRECTORY_URL = "https://claude.ai/directory/wafflebase";

type PointId = keyof ReturnType<
  typeof homeSectionsMessages
>["agents"]["points"];

const POINTS: PointId[] = ["access", "confirm", "merge"];

/**
 * The remote MCP connector: an AI assistant signs in to one workspace and
 * edits the same documents the team has open. Only what ships — Claude's
 * directory listing is live, so it gets the direct link; every other client
 * goes through the connect guide.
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
        <SectionHead title={t.title} titleId="agents-title" sub={t.sub} />

        {/* The Features section's ruled list, one row of three. */}
        <ul className="max-w-[1080px] mx-auto grid grid-cols-1 md:grid-cols-3 md:gap-x-10 list-none m-0 p-0 border-b border-[color:var(--wb-rule)]">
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
            <a href="/docs/developers/mcp">{t.connectOther}</a>
          </WbButton>
        </div>
      </div>
    </section>
  );
}
