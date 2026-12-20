---
title: chat-markdown
target-version: 0.7.0
---

# Chat Markdown

## Summary

Chat bodies are plain text today: line breaks, autolinked URLs, document
cards and `@[username](userId)` mention chips, nothing else
([chat.md § Message Body](chat.md#message-body)). This design adds
**Slack-style typed formatting** — `*bold*`, `_italic_`, `~strike~`,
`` `code` ``, fenced code blocks, `> quotes` and lists — rendered when a
message is displayed.

The body **stays plain text**. Nothing is stored differently, no column or
schema changes, no HTML is ever accepted or produced, and every consumer
that reads the body today (API, CLI, webhooks, bots, the bell) keeps
reading the same string. Formatting is a projection applied at display
time by one small parser shared by the frontend and the backend.

The shape:

- **Slack grammar first, CommonMark aliases second.** `*x*` is bold, as a
  Slack user expects. The CommonMark forms an LLM writes by habit
  (`**x**`, `~~x~~`, ```` ```ts ````, `# Heading`, `[label](url)`) are
  accepted too, so a bot's reply renders instead of showing its punctuation.
- **Code is verbatim.** Nothing inside a code span or block is a mention,
  link, card, notification, agent task or formatting — on the screen and on
  the server.
- **One parser in `@wafflebase/core/chat-markdown`**, hand-written, linear,
  producing a small AST the frontend maps to React elements. Never
  `innerHTML`.
- **Plain-text projection** for every surface that cannot render: bell
  previews, screen-reader arrival announcements, the phone actions sheet.

### Why reverse the v1 non-goal

[chat.md](chat.md) lists "Rich text / markdown formatting beyond line
breaks, links and mentions" as a non-goal (`docs/design/chat.md:61`) and
says "No HTML, no markdown in v1" (`docs/design/chat.md:539-545`). Three
things changed:

1. **Bots write markdown.** Agents are workspace members
   ([agent-runner.md](agent-runner.md)) and a Claude reply arrives full of
   `**bold**`, fenced code and bullet lists. Shown raw, the most useful
   messages in a channel are the hardest to read. The listen skill
   currently asks bots for "Plain text"
   (`plugins/wafflebase/skills/listen/SKILL.md:87`), which fights the
   model's default and loses structure (code, steps) that the reader needs.
2. **The goal is a working day without Slack.** Slack users type `*bold*`,
   backtick code and `>` quotes by reflex; the people most likely to live
   in chat (engineers, the agent-runner's users) paste code daily. A
   pasted stack trace in a proportional font with wrapped lines is not
   usable.
3. **The cost the non-goal guarded against does not apply.** The v1 line
   was about not taking on a rich-text model: HTML, sanitizers, a
   WYSIWYG composer, a body format migration. This design takes none of
   them. The body is the same string; the renderer already tokenizes it
   (`message-body.tsx:209` `bodyLinks`, `:340` `parseMentionBody`), and
   this extends that tokenizer rather than adding a second pipeline.

The safety rationale is kept intact: bodies are rendered as React text
nodes and elements built from a closed set of tags; typed `<b>` stays the
literal text `<b>` (asserted today at
`packages/frontend/tests/components/chat/message-body.test.tsx:22`); an
`href` is only ever an `http(s)` URL or an in-app path, never
`javascript:`; and only server-verified refs become cards
(`docs/design/chat.md:909-911`).

### Goals

- Typed `*bold*`, `_italic_`, `~strike~`, `` `code` ``, fenced code
  blocks, `>` quotes and `-` / `1.` lists render in the Chat page, the
  editor chat panel, threads and on phones.
- LLM-authored CommonMark (`**bold**`, ```` ```lang ````, `# heading`,
  `[label](url)`, nested lists) renders legibly without the author
  changing habits.
- Code is copyable as-is (a copy button on code blocks) and never
  triggers mentions, cards or agent tasks.
- No storage, API or webhook change; every plain-text surface shows clean
  text without markers.
- The parser is linear in body length, never throws, and handles a
  4,000-character adversarial body in well under a frame.

### Non-Goals

- **HTML in bodies**, ever. Not even a safe subset. The renderer emits only
  the elements listed under [Rendering](#rendering).
- **Headings, tables, images, horizontal rules, task lists, footnotes,
  math, mermaid.** Headings would compete with the Chat page's one `h1`
  and pollute screen-reader heading navigation; a `# line` renders as a
  bold line instead (see [Grammar](#grammar)). Tables do not fit a
  320-px docked panel or a phone, and a pipe table is readable as text.
  Images belong to the generic-file spine and arrive as cards (chat.md
  non-goal "File upload into chat"; drawn inline as pictures since
  [chat-link-previews.md](chat-link-previews.md)). Everything else is a Notes feature;
  a long structured answer belongs in a note linked as a card.
- **Syntax highlighting in v1.** Code blocks are monochrome. See
  [Phase 3](#rollout) for an optional lazy highlighter.
- **A WYSIWYG composer** or formatting toolbar. The composer stays a
  plain `<textarea>`; formatting is typed (keyboard wrappers come in
  Phase 2).
- **Retroactive opt-out.** Messages sent before this ships render with
  the new rules too; there is no per-message "format version" (it would
  need a column). The flanking rules below keep accidental formatting of
  old text rare.
- **Reusing the Notes renderer.** See [Parser](#parser).
- Slack's API-only `<url|label>` link syntax and `:shortcode:` expansion
  at render time (see [chat-reactions](#chat-reactionsmd)).

## Proposal Details

### Grammar

One grammar, two layers: **blocks** split the body into lines, then
**inlines** are parsed inside each non-code block. Inline formatting never
crosses a line break — that keeps the scan linear, matches Slack, and stops
one stray `*` from bolding the rest of a message.

#### Blocks

| Block | Recognized when | Notes |
| --- | --- | --- |
| Code fence | A line **starts** with a backtick run of length n ≥ 3 | Closed by the next run of exactly n backticks that **ends** a line (trailing spaces allowed). Content may start on the opener's line and end on the closer's (Slack's ```` ```npm i``` ```` one-liner). If the rest of the opener line is a lone word `[A-Za-z0-9_+#.-]{1,20}` and the fence is not closed on that line, it is the language label, not content. An unclosed fence runs to the end of the body. |
| Quote | A line is `>` alone or starts with `> ` | Consecutive quote lines form one quote. Inline formatting applies inside; no nested quotes (`> > x` shows `> x` inside the quote), no lists or fences inside. |
| Rest-of-message quote | A line starts with `>>>` | Everything after it, to the end of the body, is one quote (Slack). |
| Bullet list item | A line starts with optional indentation, then `-`, `*`, `+` or `•`, then a space | Consecutive items form a list. Indentation (2 spaces or 1 tab per level) nests, clamped to 3 levels. A line that is not an item ends the list (no lazy continuation). |
| Ordered list item | Optional indentation, `\d{1,3}` then `.` or `)`, then a space | The first item's number is the list's `start`. Three digits at most, so `2024. was a year` stays text. |
| Bold line (heading alias) | A line starts with `#`, `##` or `###` then a space | Rendered as a bold paragraph line, markers hidden. `#general` (no space) is untouched. |
| Paragraph | Anything else | Runs of lines, newlines preserved exactly (blank lines included), as today. |

The newline right before and right after a block is consumed by the block
boundary, so a quote or code block does not leave an extra blank line on
either side. Every other newline is kept.

#### Inlines

Scanned left to right. At each position the first rule that matches wins,
in this order; **atoms** (rows 1–5) are opaque — no formatting is parsed
inside them.

| # | Inline | Syntax | Rule |
| --- | --- | --- | --- |
| 1 | Escape | `\` + one of `` ` * _ ~ [ `` | The backslash is hidden and the character is literal. Any other `\x` is two literal characters, so `C:\Users` and regexes survive. |
| 2 | Code span | backtick run of length n … the next run of exactly n on the same line | Content verbatim; one leading and one trailing space are trimmed when both are present (CommonMark), so ``` `` `x` `` ``` shows `` `x` ``. An unmatched run is literal. |
| 3 | Mention token | `@[username](userId)` | The existing grammar (`packages/sheets/src/comment/mentions.ts:30`), unchanged. |
| 3a | Custom emoji | `:name:`, name `[a-z0-9_-]{2,32}` | Opening colon at line start or after whitespace, `(`, `*`, `_`, `~`; closing colon at line end or before whitespace, `.,!?;)`, `*`, `_`, `~`, or the opening colon of another valid `:name:` (`:aa::bb:` is two). Parsed whether or not the name exists; the renderer draws a known one and shows an unknown one as text ([chat-custom-emoji.md](chat-custom-emoji.md)). |
| 4 | Named link | `[label](url)` | `label`: no `]`, no newline, ≤200 chars, plain text (no formatting). `url`: an absolute `http(s)` URL or a root-relative document path, no whitespace, ends at the first `)`. Anything else is literal text. |
| 5 | Bare link | the existing `URL_RE` (`message-body.tsx:41-44`) | Trailing punctuation trimmed as today (`:45`), **plus `*` and `~`**, so `*see https://x.test/a*` bolds the link instead of swallowing the closer. `_` is not trimmed: `?at=` is base64url and can end in `_`. |
| 6 | Bold | `*x*`, `**x**`, `***x***` | Opener and closer runs must be the same length. A run of 4+ is literal. |
| 7 | Italic | `_x_` | Single underscore only; `__x__` is literal (so `__init__` stays `__init__`). |
| 8 | Strike | `~x~`, `~~x~~` | Same-length runs. |

**Flanking** (rows 6–8) is what keeps ordinary text unformatted. An
**opener** must be at line start or follow a character that is not an ASCII
letter or digit, and must be followed by a non-space character. A
**closer** must follow a non-space character and be at line end or followed
by a character that is not an ASCII letter or digit. The class is
deliberately *ASCII* alphanumerics: `snake_case_name`, `2*3*4` and
`file~1` stay literal, while Korean typed without spaces — `안녕*굵게*요` —
still formats, because Hangul is not in the class. `a * b * c` is literal
(space after the opener).

Formatting nests across kinds (`*_bold italic_*`, `~*gone*~`) but not
within one kind. An unmatched opener is literal. A closer pairs with the
nearest open opener of its kind (a delimiter stack per line), and openers
left on the stack at line end are literal — the usual CommonMark
"process emphasis" step, simplified because runs never span lines.

Atoms can sit inside formatting: `*@kim please look*` is a bold line with a
mention chip, `_see /s/<id>_` is an italic card.

#### Examples

| Typed | Renders as |
| --- | --- |
| `*ship it*` | **ship it** |
| `**ship it**` | **ship it** (CommonMark alias) |
| `_maybe_` | *maybe* |
| `~no~` / `~~no~~` | ~~no~~ |
| `2*3*4`, `snake_case_name`, `a * b` | unchanged |
| `안녕*하세요*` | 안녕**하세요** |
| `\*not bold\*` | \*not bold\* (backslashes hidden) |
| `` `@[kim](7)` `` | code `@[kim](7)` — no chip, no notification |
| ```` ```ts⏎const a = 1⏎``` ```` | code block labelled `ts` |
| ```` ```npm i``` ```` | one-line code block |
| `> quoted⏎> more` | one quote, two lines |
| `>>> rest` | the rest of the message quoted |
| `- a⏎  - b⏎- c` | bullet list, `b` nested |
| `3. third⏎4. fourth` | ordered list starting at 3 |
| `## Plan` | **Plan** (bold line, not a heading) |
| `[Q4 budget](https://app.test/s/<id>)` | the document card (if resolved), else a link reading "Q4 budget" |
| `[docs](https://evil.test)` | link "docs" followed by muted `evil.test` |
| `<b>hi</b>` | the literal text `<b>hi</b>` |
| `#general` | unchanged |

#### Escaping and block markers

Inline escapes are the five characters in row 1. A block marker is escaped
by a backslash **at line start**: `\- not a list`, `\1. not a list`,
`\> not a quote`, `\# not bold`, ```` \``` not a fence ````. The backslash
is hidden. Any other backslash is literal; we do not adopt CommonMark's
"any ASCII punctuation" escape because pasted Windows paths and regexes
(`\d+\.`) would silently lose characters.

### Parser

**A hand-written parser in a new `@wafflebase/core/chat-markdown`
subpath**, not a library and not the Notes renderer.

Why not `packages/notes`: its preview is markdown-it configured
`html: false` with `breaks: true` (`packages/notes/src/view/preview.ts:27-31`)
and writes an HTML string into the DOM (`preview.ts:402`
`this.el.innerHTML = md.render(markdown)`). Reusing it would mean (a)
CommonMark semantics, where `*x*` is italic — wrong for Slack users; (b) an
HTML-string output that chat has never had and would need a sanitizer
story for; (c) mention tokens, cards and in-app links are React components
with router context, which an HTML string cannot host; and (d) the bundle:
the Notes preview pulls highlight.js, KaTeX, mermaid and task-list plugins,
and `@wafflebase/notes` peers on the Yorkie SDK. markdown-it alone is far
more grammar than chat needs. Other libraries (`marked`, `micromark`,
`slack-markdown`) share (a)–(c) or are unmaintained.

Why core: the **backend** must agree with the renderer on what is code
(mentions and refs skip it) and what is a link (refs come from links), and
the bell preview needs the plain-text projection server-side. Core is the
shared foundation both already depend on, and the same move was made for
document links ("Each side used to carry its own copy",
`packages/core/src/document-link/index.ts:8-9`). Sheets depends on core, so
the mention-token grammar (`packages/sheets/src/comment/mentions.ts:30`)
moves into the new subpath as well and sheets re-exports it unchanged;
otherwise core would need a second copy of the regex.

API:

```ts
// @wafflebase/core/chat-markdown
export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'mention'; userId: string; username: string }
  | { t: 'link'; url: string; start: number }          // bare link, body offset
  | { t: 'named'; url: string; label: string; start: number }
  | { t: 'strong' | 'em' | 'strike'; c: Inline[] };
export type Block =
  | { t: 'para'; c: Inline[] }                        // newlines kept in text
  | { t: 'boldline'; c: Inline[] }
  | { t: 'quote'; c: Inline[] }                       // lines joined by '\n'
  | { t: 'fence'; lang: string | null; v: string; closed: boolean }
  | { t: 'list'; ordered: boolean; start: number; items: ListItem[] };
export interface ListItem { c: Inline[]; children: Block | null }

export function parseChatMarkdown(body: string): Block[];
/** Bell previews, announcements: markers gone, mentions as @name. */
export function chatPlainText(body: string): string;
/** Links outside code, in body order — what may become a card. */
export function chatLinks(body: string): { start: number; url: string }[];
/** The body with code content blanked to spaces (same length). */
export function maskChatCode(body: string): string;
/** Caret helpers for the composer. */
export function caretInCode(body: string, caret: number): boolean;
export function caretInOpenFence(body: string, caret: number): boolean;
```

Implementation rules:

- **Linear.** One pass splits lines and classifies blocks; one pass per
  line scans inlines with a delimiter stack. No regex with nested
  quantifiers runs on user input (the bare-link regex is the existing one,
  already linear). Code-span matching precomputes, per line, the positions
  of backtick runs by length, so a line of 4,000 lone backticks is O(n), not
  O(n²).
- **Total.** Never throws; any input yields a block list whose text,
  concatenated with the markers it consumed, is exactly the input
  (asserted by a property test).
- **Bounded output.** Nesting depth is bounded by construction (lists 3,
  inline kinds 3), so rendering never recurses deeply.
- **Pure.** No DOM, no React, no environment access — usable in Node
  (backend, CLI) and the browser.

Bundle: the frontend's `manualChunks` sends all of `/packages/core/` to the
eager `vendor-app` chunk (`packages/frontend/vite.config.ts:213-223`), and
its own comment says a subpath only some routes need "belongs in its
engine's chunk, not here, or it becomes eager on every route". The rule
gains an exception for `/packages/core/dist/chat-markdown/`, which then
lands with the lazily loaded chat UI. Expected size: a few kB minified;
`verify:frontend:chunks` guards it.

### Rendering

`MessageBody` (`packages/frontend/src/components/chat/message-body.tsx:332`)
parses once per body (`useMemo` on `body`) and maps the AST to React
elements. `linkify` / `pickCards` keep their jobs but consume
`chatLinks` / the AST's link nodes instead of running `URL_RE` themselves,
so "a card never appears for text that renders unlinked" holds by
construction rather than by two regexes agreeing.

The body's root changes from `<p>` (`message-body.tsx:376`) to a `<div>`:
`<pre>`, `<ul>` and `<blockquote>` are not valid inside a `<p>`, and React
warns on them.

| Element | Markup | Style (DESIGN.md tokens) |
| --- | --- | --- |
| Paragraph | `<p>` | as today: `text-sm text-foreground whitespace-pre-wrap break-words` |
| Bold / bold line | `<strong>` | `font-semibold` (600) — one step above the mention chip's `font-medium` (500), so a bold word never reads as a chip |
| Italic | `<em>` | `italic` (the system UI stack ships true italics; `font-synthesis-style: none` is only on `.font-display` / `.font-code`, DESIGN.md Typography) |
| Strike | `<s>` | `line-through`; `<s>` not `<del>` — this is style, not an edit record |
| Inline code | `<code>` | `font-mono` (the system mono stack: JetBrains Mono loads only on brand routes, DESIGN.md "Loading"), `bg-muted`, 1px `border-border`, `rounded-sm`, `px-1`, body size. The border and mono face keep it distinct from the neutral mention chip, which is `bg-muted` too (`message-body.tsx:395-398`) |
| Code block | `<pre><code>` | `font-mono text-xs leading-5`, `bg-muted`, 1px `border-border`, `rounded-md` (2.8px, the control radius), `p-2`, `whitespace-pre`, `overflow-x-auto`; no wrapping. Language label, when present, `text-xs text-muted-foreground` above the code inside the block |
| Quote | `<blockquote>` | `pl-3`, a 1px left rule in `muted-foreground/40` — the toolbar-separator treatment (DESIGN.md "Toolbar buttons": the plain `border` is too faint), keeping "Borders are always 1px" (DESIGN.md Shapes). Text stays `text-foreground` |
| Lists | `<ul>` / `<ol start>` / `<li>` | `list-disc` / `list-decimal`, `pl-5` (`pl-4` in the docked panel), nested `list-[circle]`; `my-0.5` |
| Named link | `<a>` | `LINK_CLASS` (`message-body.tsx:56`), label as text, `title` = full URL; an **external** named link is followed by its host in `text-muted-foreground` (`docs · evil.test`), so a label cannot pose as another site. Same-origin links show the label only |
| Bare link, card, mention | unchanged components | `BodyLink`, `DocumentCard`, the mention chip |

Blocks are separated by `mt-1` (4px, the spacing base). Colors are all
semantic tokens, so light and dark pair without new values; no code hue is
introduced (DESIGN.md "Code hues" apply to the notes editor only, and v1
has no highlighting). Syrup does not appear — the One Accent Rule holds.

**Document cards inside formatting.** A link that resolves to a ref
renders as the card wherever it sits — in a list item, a quote, bold text.
A named link to a resolved document renders the card and drops the label:
the card's title is server truth and the label is the sender's claim (the
same reason the card navigates to the stored anchor, not the body's `?at=`,
`message-body.tsx:135-142`). Links inside code are never cards.

**Mentions inside code** are text: `` `@[kim](7)` `` shows exactly that,
in mono. Code is verbatim.

**Jumbomoji** (added 2026-12-03). A body that is one to three emoji and
nothing else — one paragraph of plain text, no code, formatting, mention
or link — draws at `text-[2rem] leading-10`, as Slack does; "(edited)"
keeps its own `text-xs`. `jumbomojiCount` (core) decides it from the AST
with a data-free Unicode-property regex (flags, keycaps, skin tones, tags
and ZWJ sequences count as one emoji; a text-default character such as
`©` counts only with U+FE0F), so the log loads no emoji dataset to size a
body. Shortcodes still resolve at pick time only: a `:name:` typed and
sent as text renders as that text.

**Code block copy.** A copy button (icon `IconCopy`, `aria-label="Copy
code"`, ghost, `size-7`) sits top-right inside each code block. On a fine
pointer it appears on hover and `:focus-within`; on a coarse pointer it is
always visible at `pointer-coarse:size-11`, and the block reserves its
width as right padding so it never covers the first line. It copies the
block's content (no fences, no language label) through the existing
`copyToClipboard` toast pattern (`message-item.tsx:59`).

**Horizontal scroll.** A code block scrolls horizontally on its own; the
message log never scrolls sideways. The scrolling `<pre>` takes the row's
`tabIndex` (focusable when the row is the active tab stop, `-1`
otherwise, as links do via `tabbable`, `message-body.tsx:311-314`), so a
keyboard user can scroll it, and carries `aria-label="Code"` (or
`"Code, ts"`).

**Collapse past twelve lines.** Today a long body is clamped with
`line-clamp-12` (`message-body.tsx:48`, `:380`). `-webkit-line-clamp` is
reliable only over inline content in one block formatting context; with
`<pre>`, lists and quotes it clamps inconsistently across engines. So:

- A body that parses to paragraphs only keeps `line-clamp-12` — the
  common case is unchanged, ellipsis included.
- A body with any other block clamps by height: `max-h-60` (240px = 12 ×
  the 20px body line) with `overflow-hidden`, and the same Show more /
  Show less button. A code block's `leading-5` matches the 20px rhythm so
  the cut usually lands between lines; a partial line is acceptable,
  since the button already says there is more.
- The "is it worth measuring" shortcut (`MEASURE_MIN_CHARS`, `:54`) also
  counts fence lines, so a short-but-tall code block is measured.

A collapsed code block keeps its copy button reachable (the button is in
its first line). Copying never depends on expanding.

**"(edited)".** The marker sits after the body in a `flex-wrap` row
(`message-item.tsx:277-298`). After a trailing block it would float beside
a code block. `MessageBody` gains a `suffix` prop and places it inline at
the end of the last paragraph, or on its own line after a trailing block.

### Surfaces

- **Chat page.** As above. Threads use the same `MessageBody`, so the
  thread column needs nothing of its own.
- **Docked editor panel.** The narrow column is the reason code blocks
  scroll instead of wrapping and lists indent `pl-4`. Nothing else
  differs; the panel already shares the conversation tree with the page
  (chat.md § Frontend Structure).
- **Phone (< 640px).** Same rendering. Code blocks scroll with touch; the
  copy button is always visible (coarse pointer). The long-press actions
  sheet's preview line (`message-item.tsx:546`) uses `chatPlainText`
  instead of `mentionBodyToPlainText`, so it does not show asterisks.
- **Read-only previews** (a public channel opened from a mention, archived
  channels) render identically.

### Composer

The composer stays a plain `<textarea>` (`composer.tsx:220`). Changes:

- **Enter inside an open fence inserts a newline.** When
  `caretInOpenFence(body, caret)` is true, a plain Enter is left to the
  textarea instead of sending (`composer.tsx:89-92`). Typing ```` ``` ````
  and pressing Enter therefore starts a code block, as in Slack; typing
  the closing fence and pressing Enter sends. The IME guard is unchanged
  and still runs first (`use-mention-autocomplete.ts:164-169`).
- **Mod+Enter always sends** (and saves in the edit box), fence or not —
  the escape hatch for a message that deliberately ends inside a fence.
- **Hint.** The fine-pointer hint (`composer.tsx:278`) reads "Enter for
  new line in code · ⌘Enter to send" (Ctrl on non-Mac) while the caret is
  in an open fence.
- **The edit box** (`message-item.tsx:672-680`) follows the same Enter
  rule; Esc still cancels.
- **Mentions are never tokenized inside code.** The chat composer's
  `applyMentions` skips code ranges (`maskChatCode`), so typing `@kim`
  inside backticks stays the text `@kim`. The comment composer's
  `applySelectedMentions` (`components/comments/mentions.ts:64`) is
  untouched; chat wraps it.
- **Autocomplete is suppressed inside code** (`caretInCode`): no `@`
  member list, and no `:` shortcode list once chat-reactions adds one.
- **Length** is still the raw body measured after mention expansion
  (`composer.tsx:117-118`); markers count toward 4,000.
- **Phase 2 keyboard wrappers**: Mod+B wraps the selection in `*`, Mod+I
  in `_`, Mod+Shift+X in `~`, Mod+E in backticks (a multi-line selection
  gets a fence). They are bound on the textarea, so they never reach an
  editor's own Mod+B handler underneath the docked panel; a test asserts
  the sheet's bold does not fire.
- **Discoverability.** The Mod+/ shortcut sheet (chat.md § P2 as built)
  gains a "Formatting" section listing the syntax. There is no toolbar.

### Plain-text Degradation

The stored body is the source of truth; every surface either renders it or
shows `chatPlainText(body)`.

| Surface | Today | With this design |
| --- | --- | --- |
| Bell preview (`chat_mention`, `chat_thread_reply`) | `sanitizePreview(mentionBodyToPlainText(body))` (`notification.service.ts:468`, `:705`) | `sanitizePreview(chatPlainText(body))`: markers and escape backslashes gone, code content kept without backticks, list items as `• ` / `1. `, quotes without `>`, named links as their label. Rows written before the change keep their old text and age out |
| Screen-reader arrival announcement | `mentionBodyToPlainText` (`use-arrival-announcement.ts:11`) | `chatPlainText`, so "asterisk" is never read aloud |
| Phone actions-sheet preview | `mentionBodyToPlainText` (`message-item.tsx:546`) | `chatPlainText` |
| Copy text (menu and sheet) | `mentionBodyToPlainText` (`message-item.tsx:443`, `:536`) | **Unchanged: the source**, mentions as `@name`. Pasting back into chat round-trips the formatting; a code block survives as a fence. A native browser selection copies the rendered text, as it does anywhere |
| Edit box | source, mentions flattened (`message-item.tsx:640`) | unchanged — the source is what one edits |
| REST / `/api/v1` / CLI (`agent thread`) | raw body | **raw body**, unchanged. No `bodyHtml` or `bodyText` field: a consumer that wants plain text can import the core helper (the CLI does) |
| Webhooks | thin events, no body (`docs/design/webhooks.md` § Chat events) | unchanged; the fetched body is raw |
| Bots / agent runner | raw body in the prompt (`agent-runner.md` § Per task) | raw — a model reads markdown natively. The listen skill's "Plain text" (`SKILL.md:87`) becomes "Slack-style formatting: `*bold*` or `**bold**`, `_italic_`, `` `code` ``, fenced blocks, `>` quotes, `-` / `1.` lists; no tables or images; `#` lines show as bold" |
| Search (chat P3, `pg_trgm`) | — | indexes the raw body. `ILIKE '%very good%'` misses `*very* good`; accepted for v1. A stored stripped column is the fix if it matters, and would need a migration |
| Files list / cards | refs from every link in the body | refs only from links **outside code** (below) |

### Server Changes

The server never renders, but it must agree with the renderer on code:

- **Mentions in code do not notify.** `mentionRecipients`
  (`chat-message.service.ts:683`), the canonicalization id lookup
  (`chat-message.service.ts:549`) and the agent-task trigger
  (`chat-agent-tasks.ts:100`) read mention ids from `maskChatCode(body)`
  through one helper, `chatMentionIds(body)`. A token the composer would
  never produce but an API client sends inside backticks is therefore
  shown literally, notifies nobody and wakes no bot. Canonicalization
  (`canonicalMentions`, `chat-mentions.ts:42`) runs on the non-code
  segments only, so a literal token inside code is never rewritten — code
  is verbatim on the server too. A flattened token cannot borrow brackets
  across a code boundary, because code is fenced by backticks, which
  `TOKEN_SYNTAX` (`chat-mentions.ts:10`) does not touch, so the fixpoint
  argument is unchanged.
- **Links in code are not refs.** `extractDocumentLinks`
  (`chat-document-refs.ts:80`) iterates `chatLinks(body)` and applies its
  origin / prefix / glued-host checks to each, instead of running its own
  regex over the whole body. That also fixes a gap formatting would
  otherwise open: `LINK_OPENER` (`chat-document-refs.ts:66`) refuses a
  link glued to `*`, so `*https://app/s/<id>*` would render as a bold link
  with no card. With `chatLinks` deciding where a link starts, server and
  renderer cannot disagree.
- **Previews** use `chatPlainText` (above). `MAX_PREVIEW_LENGTH` and
  `sanitizePreview` are unchanged (`notification.service.ts:18`, `:71`).
- **No validation change.** The 4,000-character cap
  (`chat.dto.ts:18`) applies to the raw body; there is nothing to reject.

`@channel` / `@here` from [chat-presence](#chat-presencemd) go through the
same `maskChatCode`, so a broadcast typed in code is text.

### Accessibility

- Semantic elements throughout: `<strong>`, `<em>`, `<s>`, `<code>`,
  `<pre>`, `<blockquote>`, `<ul>`/`<ol>`/`<li>`. Lists keep visible
  markers (VoiceOver drops list semantics from `list-style: none`).
- No heading elements in bodies — the site header's "Chat" stays the page's
  only `h1` (chat.md § P2 as built), and a busy channel does not flood
  the headings rotor.
- Code blocks are focusable only through the row's roving tab stop, named
  `"Code"` / `"Code, <lang>"`, and scroll with arrow keys once focused. The
  copy button is a real `<button>` in the row's tab order under the same
  `tabbable` rule as links.
- External named links expose their host visibly, not only in `title`,
  which touch and screen-reader users cannot see reliably.
- Live announcements use `chatPlainText`, so the polite region reads
  words, not punctuation.
- Contrast: all colors are existing semantic pairs (foreground on muted,
  link on background, muted-foreground for labels), already asserted in
  `packages/core/test/tokens/contrast.test.ts`.

### Testing

- **Parser golden tests** (`packages/core/test/chat-markdown.test.ts`),
  table-driven `input → AST`: every row of the Examples table; each
  flanking edge (`2*3*4`, `snake_case`, `a * b`, Hangul adjacency, URL
  ending in `_`, `*` / `~` trimmed off a bolded URL); every escape and
  line-start marker escape; fences (same-line, language label vs content,
  4-backtick fence containing ```` ``` ````, unclosed fence); list
  nesting and the 3-level clamp; `>>>`; mention tokens inside code, bold
  and links; named-link refusals (`javascript:`, spaces, `data:`).
- **Adversarial and performance**, each at the 4,000-char cap, asserted
  under a generous CI bound (20 ms) and expected well under 1 ms locally:
  4,000 `*`; 4,000 backticks; `` `a `` × 2,000; `*a ` × 1,333;
  `_a_`-nesting; 2,000 lines of `>`; 1,300 nested list lines; 4,000 `[`;
  mixed `@[` / `](` fragments (the shapes `chat-mentions.ts` already
  guards against).
- **Property tests** (fast-check style, random strings over
  `` *_~`>#-•[]()@\/:.⏎ a가1 ``): parsing never throws; the AST accounts
  for every input character (lossless); `chatPlainText` contains no
  marker the AST consumed and is never longer than the input;
  `chatLinks(body)` ⊆ the old `bodyLinks(body)` set and differs only by
  links inside code.
- **Frontend** (`packages/frontend/tests/components/chat/message-body.test.tsx`):
  the existing "renders markup as text" and `javascript:` tests stay; no
  `dangerouslySetInnerHTML` anywhere in the chat tree (a grep test); card
  in a list item and in a quote; named link to a resolved document shows
  the card, not the label; external named link shows its host; mention in
  code is text; collapse uses `line-clamp-12` for paragraphs and
  `max-h-60` with blocks (the existing `querySelector("p")` assertions at
  `:129`, `:290` move to the root `div`); "(edited)" placement; code copy
  writes the content without fences.
- **Composer** (`composer.test.tsx`): Enter in an open fence inserts a
  newline; Enter after the closing fence sends; Mod+Enter sends in a
  fence; IME Enter still never sends; `@` autocomplete stays closed in
  code; a picked mention inside backticks is not tokenized.
- **Backend**: a token inside backticks creates no `chat_mention` and no
  agent task; a document URL inside a fence creates no ref; a bolded
  document URL creates one; bell preview text is stripped.
- **Browser lane**: one visual snapshot of a message containing every
  element, light and dark, at desktop and 393-px widths, in the Chat page
  and the docked panel.

### Rollout

1. **P1 — Render and agree.** Core subpath (parser, `chatPlainText`,
   `chatLinks`, `maskChatCode`, caret helpers; mention grammar moved in,
   sheets re-exports), the `vite.config.ts` chunk exception, `MessageBody`
   rendering and collapse, code copy button, composer Enter-in-fence and
   Mod+Enter, autocomplete suppression, plain-text surfaces, server
   mention / ref / preview changes, listen-skill wording, and the chat.md
   non-goal amended to point here. The frontend half is safe to ship ahead
   of the backend (deploy skew, chat.md § Risks): an old backend still
   notifies for a token in code and cards a link in code — both are
   today's behavior — while the new frontend simply renders the code.
2. **P2 — Composer comfort.** Mod+B / I / Shift+X / E wrappers, the
   "Formatting" section in the Mod+/ sheet, the `:shortcode:` interplay
   once chat-reactions lands.
3. **P3 — Optional highlighting.** If asked for: a lazily imported
   highlighter for fenced blocks with a known language, loaded only when a
   rendered message has one, using the GitHub palette DESIGN.md already
   sanctions for notes ("Code hues"). It would share the notes'
   `highlight.js/lib/common` import so the chunk exists once. Not
   committed.

### As built (P1 + P2)

P1 and P2 shipped as designed; P3 (highlighting) is not built. Where the
code settled a detail the text above left open, or differs from it:

- **Mention tokens are per line**, like every other inline: a token
  cannot span a line break. The server reads mention ids from the AST
  (`chatMentionIds`) rather than a regex over `maskChatCode(body)`, and
  `canonicalMentions` rewrites only tokens outside code, line by line, so
  the screen and the server agree token for token.
- **A token is a mention wherever it sits outside code.** A bare link
  stops before a token inside it (the old renderer split mentions out
  first), and a named link whose label or url holds a token is refused.
  A bare document path right after a token still links, as before.
  `@[channel](!channel)` / `@[here](!here)` are ordinary tokens.
- **Emphasis pairing**: a closer pairs only with the nearest open opener
  of its kind, and only when the run lengths match; same-kind nesting is
  unwrapped (`**a *b* c**` is one bold run), so depth stays ≤ 3.
- **Extra core exports**: `chatMentionIds`, `chatCodeRanges` (code ranges
  include their backticks and fence lines; `maskChatCode` blanks them but
  keeps newlines), `blocksLinks`, `blocksPlainText`. `ListItem.children`
  is typed `ListBlock | null`. The caret helpers read the text before the
  caret, so a caret inside a closed fence counts as in it.
- **`extractDocumentLinks`** keeps its glued-host check; `*`, `_` and `~`
  join the characters that may open a link, so `*<url>*` cards.
- **`chatPlainText`** numbers ordered items from `start` and indents
  nested items two spaces, so it can be longer than a body with lists; the
  property test asserts "never longer" for bodies without lists.
- **Renderer**: the root `<div>` is `basis-full` in the message row and an
  `@container/body`, so lists are `pl-4` and `pl-5` from `@md` — the
  docked panel and phones get `pl-4` without knowing where they are. A
  named root-relative link with no card is an in-app link reading its
  label. The "is it worth measuring" count adds two lines per fence. The
  row's own "mentions me" wash (`mentionsUser`) also ignores code.
- **Tests**: property tests use a seeded PRNG (fast-check is not a core
  dependency); the old-linkifier comparison excuses links that an old
  match swallowed from inside what is now code or a named link.

### Interactions with Sibling Designs

Written in parallel; these are the seams.

#### chat-reactions.md

- **Shortcodes resolve at pick time, not render time.** The reactions
  doc's `:` autocomplete in the composer should insert the Unicode emoji,
  so the body never needs `:tada:` expansion and the inline grammar gains
  no ninth rule. If it instead stores shortcodes, they must be an atom
  (rule between 3 and 4) so `:smile_cat:` is not italicized.
- The `:` list is suppressed in code (`caretInCode`), like `@`.
- The reaction row renders under the body; with `MessageBody`'s new
  `suffix` slot, "(edited)" and reactions must not both claim the last
  line. Proposal: `suffix` is only "(edited)"; reactions stay a separate
  row after the body.
- Collision: `composer.tsx`, `use-mention-autocomplete.ts` (or a
  generalized trigger-autocomplete hook), `message-item.tsx`.

#### chat-presence.md

- `@channel` / `@here` are plain words, not bracket tokens, so the parser
  leaves them as text and they render however presence decides (chip or
  text) — but that detection must run on `maskChatCode(body)`, so
  `` `@here` `` in code broadcasts nothing. Emphasis does not matter:
  `*@here*` still broadcasts.
- If presence renders them as chips, they become an atom in the inline
  table (beside rule 3) so their text is not split by emphasis
  delimiters.
- Typing indicators read only keystrokes, never the parse; no conflict.
- Collision: `chat-message.service.ts` (`mentionRecipients` /
  `chatMentionIds`), `notification.service.ts` (preview path),
  `use-mention-autocomplete.ts` (special entries), `message-body.tsx`.

#### chat-message-links.md

- A message permalink (`message-links.ts:18`,
  `/w/:wid/chat/:cid?message=:mid`) is a bare same-origin link: the
  parser yields it via `chatLinks` and today it renders as an in-place
  `InAppLink`. If message-links unfurls it into a quoted card, that card
  should render **after** the body as a block attachment (an inline block
  inside a paragraph breaks the clamp and wrapping), drawn with this
  design's quote rule (1px `muted-foreground/40`, `pl-3`) plus an author
  and time line, so a quoted message and a `>` quote read as one family.
- The unfurl's preview text of the quoted message is `chatPlainText` of
  its body, clamped — never a nested rendered body (no recursion, no
  nested code blocks).
- `?message=` deep links into a collapsed long message should expand it;
  the collapse state lives in `MessageBody`, so the scroll-to-message
  path needs a way to request expansion (a prop or context).
- Collision: `message-body.tsx` (link renderer, collapse), `message-item.tsx`.

#### Files expected to collide

`packages/frontend/src/components/chat/message-body.tsx` (all four
designs), `composer.tsx`, `message-item.tsx`,
`use-mention-autocomplete.ts`, `packages/backend/src/chat/chat-message.service.ts`,
`packages/backend/src/notification/notification.service.ts`,
`packages/backend/src/chat/chat-agent-tasks.ts`, `docs/design/chat.md`
(each design amends its non-goals or Message Body), `docs/design/README.md`,
`packages/frontend/tests/components/chat/message-body.test.tsx`. Files only
this design touches: `packages/core/src/chat-markdown/*`,
`packages/core/package.json` (exports), `packages/sheets/src/comment/mentions.ts`
(re-export), `packages/frontend/vite.config.ts`,
`packages/backend/src/chat/chat-document-refs.ts`,
`packages/backend/src/chat/chat-mentions.ts`,
`packages/frontend/src/components/chat/use-arrival-announcement.ts`,
`plugins/wafflebase/skills/listen/SKILL.md`, and the Mod+/ shortcut sheet.

### Risks and Mitigation

- **Retroactive formatting of old messages.** `*sigh*` sent last month
  becomes bold. Flanking keeps arithmetic, identifiers and spaced
  asterisks literal; the change is cosmetic and never hides text (markers
  are the only thing removed). No format-version column, by design.
- **Slack vs CommonMark meaning of `*x*`.** An LLM's `*italic*` renders
  bold; a note's `*italic*` pasted from Notes changes weight. Emphasis
  survives either way, and the listen skill tells bots to use `_x_` for
  italic. Recorded rather than reconciled: Slack habit wins in a Slack
  replacement.
- **Spoofed link labels.** `[google.com](https://evil.test)` is the classic
  phish. External named links always show their real host beside the
  label; a named link to a document becomes the server-resolved card, not
  the label.
- **Renderer and server disagree on code or links.** One implementation in
  core, used by both; the property test pins `chatLinks` to the old link
  set outside code.
- **Pathological input.** A hand-written linear scanner, per-line inline
  scope, bounded nesting, and adversarial tests at the cap. No
  user-controlled regex backtracking is introduced.
- **Clamp regressions.** Paragraph-only bodies keep the exact current
  mechanism; only bodies with blocks use the height clamp.
- **Eager bundle growth.** The core rule in `vite.config.ts` would make the
  parser eager on every route; the explicit exception keeps it in the chat
  chunk, and `verify:frontend:chunks` would flag a miss.
- **Docked panel width.** Code scrolls, lists indent less, and tables are
  not rendered, so nothing forces the panel wider.
- **Deploy skew.** Frontend-first is safe (see Rollout). A backend that
  ships first stops notifying for tokens in code that an old frontend
  still displays as chips — rare, since the old composer only tokenized
  picked mentions, and harmless.

## Open Questions

- Should `__x__` be bold (CommonMark) at the cost of `__init__`-style
  identifiers? Current answer: no; code spans are the answer for
  identifiers, and LLMs rarely use `__`.
- Should a `# heading` line be a bold line (current proposal) or stay
  literal as in Slack? Bold line serves bot output; literal is purer Slack.
- Copy text: source (current proposal) or the rendered plain text? Source
  round-trips into chat; rendered pastes cleaner into email.
- Is a stripped search column worth a migration in chat P3, or is raw
  `pg_trgm` over markers good enough?
- Should Phase 3 highlighting exist at all, given the docked panel's
  width and the One Accent Rule's spirit in chrome?
