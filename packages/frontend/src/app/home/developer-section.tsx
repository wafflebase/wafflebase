import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { cliUrl, mcpUrl, restApiUrl } from "./docs-links";
import { docsUrl } from "./site-pages";
import { SectionHead } from "./primitives/section-head";
import { homeSectionsMessages } from "./sections.messages";

const API = "/api/v1/workspaces/:wid/documents/:did";

const restApiCode = `# Read cells (with optional range)
curl ${API}/\\
  tabs/:tid/cells?range=A1:C10 \\
  -H "Authorization: Bearer wfb_..."

# Write a cell
curl -X PUT ${API}/\\
  tabs/:tid/cells/B2 \\
  -d '{"value": "Hello"}'

# Set a formula
curl -X PUT ${API}/\\
  tabs/:tid/cells/C1 \\
  -d '{"formula": "=SUM(A1:B1)"}'

# Read a document's content tree
curl ${API}/content \\
  -H "Authorization: Bearer wfb_..."`;

const mcpCode = `# Connect Claude Code to your workspace
$ claude mcp add --transport http \\
    wafflebase https://api.wafflebase.io/mcp

# Then sign in and approve access
$ claude
> /mcp

# Self-hosted? Use your API address + /mcp
$ claude mcp add --transport http \\
    wafflebase https://api.example.com/mcp`;

const cliCode = `# List documents
$ wafflebase docs list
[
  {"id": "abc-123",
   "title": "Q1 Report",
   "type": "sheet"}
]

# Read cells (range or single)
$ wafflebase sheets cells get abc-123 A1:C10
$ wafflebase sheets cells get abc-123 A1

# Write a cell value
$ wafflebase sheets cells set abc-123 \\
    A1 "Revenue"

# Render a doc as Markdown
$ wafflebase docs content abc-123 \\
    --format md`;

type TokenType =
  | "comment"
  | "string"
  | "flag"
  | "cmd"
  | "method"
  | "prompt"
  | "text";

type Token = { type: TokenType; value: string };

const COMMANDS = new Set(["curl", "wafflebase", "claude", "echo"]);
const METHODS = new Set(["GET", "PUT", "PATCH", "DELETE", "POST"]);

function tokenizeLine(line: string): Token[] {
  const trimmed = line.trimStart();

  if (trimmed.startsWith("#")) {
    return [{ type: "comment", value: line }];
  }

  const tokens: Token[] = [];
  let i = 0;

  if (trimmed.startsWith("$")) {
    const indent = line.length - trimmed.length;
    if (indent > 0) tokens.push({ type: "text", value: line.slice(0, indent) });
    tokens.push({ type: "prompt", value: "$ " });
    i = indent + 2;
  }

  let buf = "";
  while (i < line.length) {
    const ch = line[i];

    if (ch === '"' || ch === "'") {
      if (buf) {
        pushWord(buf, tokens);
        buf = "";
      }
      const quote = ch;
      let j = i + 1;
      while (j < line.length && line[j] !== quote) {
        if (line[j] === "\\" && j + 1 < line.length) j++;
        j++;
      }
      tokens.push({ type: "string", value: line.slice(i, j + 1) });
      i = j + 1;
      continue;
    }

    if (ch === " " || ch === "\t") {
      if (buf) {
        pushWord(buf, tokens);
        buf = "";
      }
      tokens.push({ type: "text", value: ch });
      i++;
      continue;
    }

    buf += ch;
    i++;
  }
  if (buf) pushWord(buf, tokens);
  return tokens;
}

function pushWord(word: string, tokens: Token[]) {
  if (word.startsWith("--") || /^-[a-zA-Z]$/.test(word)) {
    tokens.push({ type: "flag", value: word });
  } else if (COMMANDS.has(word)) {
    tokens.push({ type: "cmd", value: word });
  } else if (METHODS.has(word)) {
    tokens.push({ type: "method", value: word });
  } else {
    tokens.push({ type: "text", value: word });
  }
}

const TOKEN_CLASSES: Record<TokenType, string> = {
  // Upright: JetBrains Mono's italic is not loaded, and the 50% tone alone
  // already sets a comment apart from the command it annotates. 50% is the
  // floor: 4.97:1 on the terminal background (38% was 3.4:1).
  comment:
    "text-[color:color-mix(in_srgb,var(--wb-terminal-fg)_50%,transparent)]",
  string: "text-[color:var(--wb-butter)]",
  // The terminal's own locked hues, not `--wb-leaf` / `--wb-berry`: those
  // flip with the theme, and their light stops are 3.65:1 / 3.69:1 on this
  // roast. The bright stops are 8.80:1 / 6.25:1 in both themes.
  flag: "text-[color:var(--wb-terminal-flag)]",
  cmd: "text-[color:var(--wb-terminal-keyword)] font-semibold",
  method: "text-[color:var(--wb-terminal-keyword)] font-semibold",
  prompt:
    "text-[color:color-mix(in_srgb,var(--wb-terminal-fg)_55%,transparent)]",
  text: "text-[color:color-mix(in_srgb,var(--wb-terminal-fg)_90%,transparent)]",
};

function highlightCode(code: string): ReactNode[] {
  return code.split("\n").map((line, li) => {
    const tokens = tokenizeLine(line);
    return (
      <span key={li}>
        {li > 0 && "\n"}
        {tokens.map((t, ti) => (
          <span key={ti} className={TOKEN_CLASSES[t.type]}>
            {t.value}
          </span>
        ))}
      </span>
    );
  });
}

type TabKey = "mcp" | "rest" | "cli";

const TABS: {
  key: TabKey;
  label: string;
  file: string;
  href: string;
  code: string;
}[] = [
  {
    key: "mcp",
    label: "MCP",
    file: "connect.sh",
    get href() { return mcpUrl(); },
    code: mcpCode,
  },
  {
    key: "rest",
    label: "REST API",
    file: "rest-api.sh",
    get href() { return restApiUrl(); },
    code: restApiCode,
  },
  {
    key: "cli",
    label: "CLI",
    file: "wafflebase.sh",
    get href() { return cliUrl(); },
    code: cliCode,
  },
];

/** The docs as Markdown for agents: a file beside the pages. */
const llmsTxtUrl = () => docsUrl("llms.txt");

/**
 * Every machine interface beside the snippet. Only what ships; there is no
 * chat API, so nothing here promises one.
 */
const INTEGRATIONS: {
  id: "mcp" | "bots" | "webhooks" | "llms";
  href: string;
}[] = [
  {
    id: "mcp",
    get href() { return mcpUrl(); },
  },
  {
    id: "bots",
    get href() { return docsUrl("developers/bots"); },
  },
  {
    id: "webhooks",
    get href() { return docsUrl("developers/webhooks"); },
  },
  {
    id: "llms",
    get href() { return llmsTxtUrl(); },
  },
];

export function DeveloperSection() {
  const [tab, setTab] = useState<TabKey>("mcp");
  const active = TABS.find((t) => t.key === tab) ?? TABS[0];

  const handleTabKey = (e: React.KeyboardEvent, key: TabKey) => {
    const idx = TABS.findIndex((t) => t.key === key);
    let next: number;
    if (e.key === "ArrowRight") next = (idx + 1) % TABS.length;
    else if (e.key === "ArrowLeft") next = (idx - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = TABS.length - 1;
    else return;
    e.preventDefault();
    const nextKey = TABS[next].key;
    setTab(nextKey);
    document.getElementById(`dev-tab-${nextKey}`)?.focus();
  };
  const m = homeSectionsMessages().developer;

  return (
    <section
      id="developers"
      aria-labelledby="developers-title"
      className="bg-[color:var(--wb-bg)] py-16 md:py-20 px-6 md:px-8"
    >
      <div className="max-w-[1200px] mx-auto">
        <SectionHead
          title={m.title}
          titleId="developers-title"
          sub={m.sub}
        />

        <div
          data-selection="dark"
          className="max-w-[960px] mx-auto rounded-2xl overflow-hidden bg-[color:var(--wb-terminal-bg)]"
          style={{
            boxShadow:
              "0 30px 60px -30px color-mix(in srgb, var(--wb-syrup-deep) 30%, transparent)",
          }}
        >
          {/* Tabs */}
          <div
            role="tablist"
            aria-label={m.tablist}
            className="flex items-center px-2 border-b"
            style={{
              background:
                "color-mix(in srgb, var(--wb-terminal-bg) 90%, var(--wb-syrup-deep))",
              borderBottomColor:
                "color-mix(in srgb, var(--wb-terminal-fg) 10%, transparent)",
            }}
          >
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                id={`dev-tab-${t.key}`}
                aria-selected={tab === t.key}
                aria-controls={`dev-panel-${t.key}`}
                tabIndex={tab === t.key ? 0 : -1}
                onClick={() => setTab(t.key)}
                onKeyDown={(e) => handleTabKey(e, t.key)}
                className={cn(
                  "inline-flex items-center gap-2 px-4 py-3.5 -mb-px font-code text-[13px] border-b-2 cursor-pointer transition-colors",
                  tab === t.key
                    ? "text-[color:var(--wb-butter)] border-[color:var(--wb-butter)]"
                    : "text-[color:color-mix(in_srgb,var(--wb-terminal-fg)_55%,transparent)] border-transparent hover:text-[color:var(--wb-terminal-fg)]",
                )}
              >
                {t.label}
                <span
                  className="hidden sm:inline-block font-code text-[11px] px-1.5 py-0.5 rounded-full"
                  style={{
                    background:
                      "color-mix(in srgb, var(--wb-terminal-fg) 8%, transparent)",
                    // 58%: 5.3:1 on the chip over the tab bar (50% was 4.3:1).
                    color:
                      "color-mix(in srgb, var(--wb-terminal-fg) 58%, transparent)",
                  }}
                >
                  {t.file}
                </span>
              </button>
            ))}
            <span className="flex-1" />
          </div>

          {/* Code body. It scrolls sideways rather than wrapping (a wrapped
              shell command reads as two), so on a phone the lines run off
              the right edge; the fade there, over the 24px gutter, says the
              line goes on instead of cutting a word in half. The gutter is
              the fade's width, so a line scrolled to its end sits clear of
              it. */}
          <pre
            role="tabpanel"
            id={`dev-panel-${active.key}`}
            aria-labelledby={`dev-tab-${active.key}`}
            className="m-0 px-6 md:px-8 py-7 overflow-x-auto font-code text-[14px] leading-7 whitespace-pre [mask-image:linear-gradient(to_right,#000_calc(100%-1.5rem),transparent)] md:[mask-image:none]"
          >
            {highlightCode(active.code)}
          </pre>

          {/* Footer link */}
          <div
            className="px-6 md:px-8 py-4 border-t"
            style={{
              borderTopColor:
                "color-mix(in srgb, var(--wb-terminal-fg) 10%, transparent)",
            }}
          >
            <a
              href={active.href}
              className="font-body text-[14px] no-underline transition-colors text-[color:color-mix(in_srgb,var(--wb-terminal-fg)_70%,transparent)] hover:text-[color:var(--wb-butter)]"
            >
              {m.tabs[active.key]}
            </a>
          </div>
        </div>

        <ul className="max-w-[960px] mx-auto mt-10 md:mt-12 grid grid-cols-1 md:grid-cols-2 md:gap-x-10 list-none p-0 border-b border-[color:var(--wb-rule)]">
          {INTEGRATIONS.map(({ id, href }) => (
            <li key={id} className="border-t border-[color:var(--wb-rule)]">
              <a
                href={href}
                className="group flex items-baseline justify-between gap-4 py-4 no-underline focus-ring"
              >
                <span className="min-w-0">
                  <span className="block font-body font-semibold text-[15px] text-[color:var(--wb-ink)] transition-colors group-hover:text-[color:var(--wb-syrup-deep)]">
                    {m.integrations[id].title}
                  </span>
                  <span className="block font-body text-[14px] leading-[1.5] text-[color:var(--wb-sub)] mt-1 text-pretty">
                    {m.integrations[id].description}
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
