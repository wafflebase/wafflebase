import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  Link,
  useInRouterContext,
  useNavigate,
} from "react-router-dom";
import { DOCUMENT_ROUTE_LETTERS } from "@wafflebase/core/document-link";
import {
  blocksLinks,
  jumbomojiCount,
  parseChatMarkdown,
  type Block,
  type Inline,
  type ListBlock,
} from "@wafflebase/core/chat-markdown";
import type { ChatDocumentRefDto } from "@/api/chat";
import { typeMeta } from "@/app/documents/document-type-meta";
import { isBroadcastId } from "./broadcast";
import { useBroadcastAddressesReader } from "./use-broadcast";
import { cn } from "@/lib/utils";
import { useOpenChatLink } from "./chat-link-context";
import { parseChatMessageLink } from "./message-links";
import { isPictureRef } from "./picture-refs";
import { CodeBlock } from "./code-block";
import { CustomEmojiImage } from "./emoji-glyph";
import { useCustomEmoji, type CustomEmojiSet } from "./use-custom-emoji";
import { ProfileCard } from "./profile-card";
import { messageMessages } from "./message.messages";
import {
  anchorLabel,
  buildDocumentPath,
  decodeAnchor,
  parseDocumentLink,
  routerBasename,
} from "./document-link";

/** Bodies collapse past this many lines behind "Show more". */
const COLLAPSED_LINES = 12;
/**
 * Below both of these a body cannot reach the clamp at any width the log is
 * drawn at, so it is not measured: most messages are one line, and a
 * ResizeObserver per line of a long log is work for nothing.
 */
const MEASURE_MIN_CHARS = 240;

const LINK_CLASS = "text-link underline-offset-2 break-all hover:underline";

/**
 * The app's own pages: a workspace, a document of any type, a share or
 * template link. The origin also serves things the router has no route for —
 * the docs site under `/docs`, the API, images — so a same-origin link is
 * routed in place only when its path (after the basename) is one of these.
 */
const IN_APP_PATH = new RegExp(
  `^/(?:(?:w|${DOCUMENT_ROUTE_LETTERS.join("|")}|shared|t|invite)/|(?:documents|templates|settings)(?:[/?#]|$))`,
);

/** Whether `url` is this app's own origin, and so opens in this tab. */
function isSameOrigin(url: string): boolean {
  try {
    return new URL(url).origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * A link to a page of this app: the router navigates to it in place, as a
 * link in the sidebar would, instead of opening a second copy of the app.
 * Modified clicks (a new tab on purpose) are left to the browser. Needs a
 * router; the log's timestamps use it too, for their message's own link.
 */
export function InAppLink({
  url,
  tabIndex,
  label,
  title,
  className = LINK_CLASS,
  children,
}: {
  url: string;
  tabIndex?: number;
  /** A named link's label, shown instead of the URL (then its tooltip). */
  label?: string;
  title?: string;
  className?: string;
  /** Drawn instead of the label or URL. */
  children?: ReactNode;
}) {
  const navigate = useNavigate();
  const openChatLink = useOpenChatLink();
  // Cut off the basename, so `/app/w/1/chat` navigates to `/w/1/chat`.
  const base = routerBasename();
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    const target = new URL(url);
    if (base && !target.pathname.startsWith(base)) return;
    const path = target.pathname.slice(base.length) || "/";
    // Anything else on this origin is a plain same-tab page load.
    if (!IN_APP_PATH.test(path)) return;
    e.preventDefault();
    // Inside the editor's chat panel a message link opens there.
    const chat = openChatLink && parseChatMessageLink(path, target.search);
    if (chat && openChatLink(chat)) return;
    navigate(`${path}${target.search}${target.hash}`);
  };
  return (
    <a
      href={url}
      onClick={onClick}
      tabIndex={tabIndex}
      title={title ?? (label === undefined ? undefined : url)}
      className={className}
    >
      {children ?? label ?? url}
    </a>
  );
}

function BodyLink({ url, tabIndex }: { url: string; tabIndex?: number }) {
  const routed = useInRouterContext();
  if (isSameOrigin(url)) {
    return routed ? (
      <InAppLink url={url} tabIndex={tabIndex} />
    ) : (
      <a href={url} tabIndex={tabIndex} className={LINK_CLASS}>
        {url}
      </a>
    );
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      tabIndex={tabIndex}
      className={LINK_CLASS}
    >
      {url}
    </a>
  );
}

/** `https://evil.test/a` → `evil.test`; the raw URL when it does not parse. */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * A `[label](url)` link: the label, with the full URL as its tooltip. An
 * external one is followed by its real host (`docs · evil.test`) so a label
 * cannot pose as another site; this app's own links show the label only. A
 * root-relative document path is this app's own.
 */
function NamedLink({
  url,
  label,
  tabIndex,
}: {
  url: string;
  label: string;
  tabIndex?: number;
}) {
  const routed = useInRouterContext();
  const href = url.startsWith("/")
    ? `${window.location.origin}${routerBasename()}${url}`
    : url;
  if (isSameOrigin(href)) {
    return routed ? (
      <InAppLink url={href} tabIndex={tabIndex} label={label} />
    ) : (
      <a href={href} title={href} tabIndex={tabIndex} className={LINK_CLASS}>
        {label}
      </a>
    );
  }
  return (
    <>
      <a
        href={href}
        title={href}
        target="_blank"
        rel="noopener noreferrer"
        tabIndex={tabIndex}
        className={LINK_CLASS}
      >
        {label}
      </a>
      <span className="text-muted-foreground"> · {hostOf(href)}</span>
    </>
  );
}

/**
 * A link the server resolved to a document of this workspace: type icon in
 * its hue, title, and the anchor's label. It opens the document in place
 * with the chat panel on `channelId`, at the anchor the server validated and
 * stored — the one the label describes — never the body's raw `?at=`, which
 * the sender is free to make say something else. The raw URL stays
 * reachable as the tooltip.
 */
function DocumentCard({
  url,
  docRef,
  channelId,
  tabIndex,
}: {
  url: string;
  docRef: ChatDocumentRefDto;
  channelId?: string;
  tabIndex?: number;
}) {
  const routed = useInRouterContext();
  const { Icon, color } = typeMeta(docRef.type);
  const label = anchorLabel(docRef.anchor);
  const path = buildDocumentPath(
    { id: docRef.documentId, type: docRef.type },
    { chat: channelId, at: docRef.anchor },
  );
  // Exactly the 20px line it sits on — an 18px line inside a 1px border —
  // so a card mid-paragraph does not push its line apart from the others.
  const className =
    "inline-flex max-w-full items-center gap-1 rounded-sm border border-border bg-background px-1.5 align-bottom text-sm leading-4.5 text-foreground no-underline outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50";
  const content = (
    <>
      <Icon className={cn("size-3.5 shrink-0", color)} aria-hidden="true" />
      <span className="min-w-0 truncate font-medium">{docRef.title}</span>
      {label && (
        <span className="min-w-0 truncate text-muted-foreground">
          <span aria-hidden="true">· </span>
          {label}
        </span>
      )}
    </>
  );
  return routed ? (
    <Link
      to={path}
      title={url}
      tabIndex={tabIndex}
      data-document-card={docRef.documentId}
      className={className}
    >
      {content}
    </Link>
  ) : (
    <a
      href={url}
      title={url}
      tabIndex={tabIndex}
      data-document-card={docRef.documentId}
      className={className}
    >
      {content}
    </a>
  );
}


interface RenderContext {
  tabIndex: number | undefined;
  tabbable: boolean;
  refs: ReadonlyMap<string, ChatDocumentRefDto>;
  channelId?: string;
  /** Set, a person's mention opens their profile card. */
  workspaceId?: string;
  me?: number;
  /**
   * Whether a mention token addresses the reader: their own id, or
   * `@channel` / `@here` when they are a member of the channel.
   */
  isSelf: (userId: string) => boolean;
  /** Per document, which of its links (in body order) renders as the card. */
  cardAt: ReadonlyMap<string, number>;
  /** Per document, how many of its links have been rendered so far. */
  seen: Map<string, number>;
  /** The workspace's custom emoji: a `:name:` it has draws as the image. */
  emoji: CustomEmojiSet;
  /** Whether the body is drawn large (`jumbomojiCount`). */
  jumbo: boolean;
}

/** Key-order-insensitive JSON, since a stored anchor comes back from jsonb. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(record[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * Which link to each referenced document is its card. The server keeps one
 * ref per document, so a body that links one document twice has a single
 * stored anchor; carding every link would label — and send — the second to
 * the first's place. The card goes on the first link whose own `?at=`
 * decodes to the stored anchor, else (the stored one matching none) on the
 * first link; the rest stay plain links to where they say.
 *
 * `links` are the body's links outside code in body order (`blocksLinks`),
 * the same list the server reads refs from, so a card never appears for
 * text that renders unlinked.
 */
function pickCards(
  links: ReadonlyArray<{ url: string }>,
  refs: ReadonlyMap<string, ChatDocumentRefDto>,
): Map<string, number> {
  const counts = new Map<string, number>();
  const matched = new Map<string, number>();
  for (const { url } of links) {
    const doc = parseDocumentLink(url);
    const docRef = doc ? refs.get(doc.documentId) : undefined;
    if (!doc || !docRef) continue;
    const index = counts.get(doc.documentId) ?? 0;
    counts.set(doc.documentId, index + 1);
    if (
      !matched.has(doc.documentId) &&
      canonical(decodeAnchor(doc.at, docRef.type)) === canonical(docRef.anchor)
    ) {
      matched.set(doc.documentId, index);
    }
  }
  return new Map([...counts.keys()].map((id) => [id, matched.get(id) ?? 0]));
}

/**
 * Whether the body is nothing but links to picture refs: what the paste,
 * drop and paperclip path writes. The pictures after the body say it all,
 * so the raw URLs are not drawn above them (as in Slack).
 */
function picturesOnly(
  blocks: ReturnType<typeof parseChatMarkdown>,
  refs: ChatDocumentRefDto[] | undefined,
): boolean {
  const pictures = new Set(
    (refs ?? []).filter(isPictureRef).map((r) => r.documentId),
  );
  if (pictures.size === 0 || blocks.length !== 1 || blocks[0].t !== "para") {
    return false;
  }
  let linked = false;
  for (const inline of blocks[0].c) {
    if (inline.t === "text" && inline.v.trim() === "") continue;
    if (inline.t !== "link") return false;
    const doc = parseDocumentLink(inline.url);
    if (!doc || !pictures.has(doc.documentId)) return false;
    linked = true;
  }
  return linked;
}

/** The card for `url` if it is the chosen link to a referenced document. */
function cardFor(url: string, key: string, ctx: RenderContext): ReactNode {
  const doc = parseDocumentLink(url);
  const docRef = doc ? ctx.refs.get(doc.documentId) : undefined;
  if (!doc || !docRef) return null;
  const index = ctx.seen.get(doc.documentId) ?? 0;
  ctx.seen.set(doc.documentId, index + 1);
  if (ctx.cardAt.get(doc.documentId) !== index) return null;
  return (
    <DocumentCard
      key={key}
      url={url}
      docRef={docRef}
      channelId={ctx.channelId}
      tabIndex={ctx.tabIndex}
    />
  );
}

/**
 * React nodes for inlines. Built by plain calls, in body order, never
 * through child components: `ctx.seen` counts links as they are drawn, and
 * that order must be the order `pickCards` counted them in.
 */
function renderInlines(
  inlines: Inline[],
  prefix: string,
  ctx: RenderContext,
): ReactNode[] {
  return inlines.map((node, i) => {
    const key = `${prefix}.${i}`;
    switch (node.t) {
      case "text":
        return node.v;
      case "code":
        return (
          <code
            key={key}
            className="rounded-sm border border-border bg-muted px-1 font-mono"
          >
            {node.v}
          </code>
        );
      case "mention": {
        const props = {
          "data-mention-user-id": node.userId,
          "data-mention-self": ctx.isSelf(node.userId) || undefined,
          title: node.username,
          className: cn(
            "rounded-sm px-0.5 font-medium",
            ctx.isSelf(node.userId)
              ? "bg-selected text-selected-foreground"
              : "bg-muted text-foreground",
          ),
        };
        const userId = Number(node.userId);
        // A person's mention opens their card; `@channel` names no one.
        if (!ctx.workspaceId || isBroadcastId(node.userId) || !userId) {
          return (
            <span key={key} {...props}>
              @{node.username}
            </span>
          );
        }
        return (
          <ProfileCard
            key={key}
            workspaceId={ctx.workspaceId}
            user={{ id: userId, username: node.username, photo: null }}
            me={ctx.me}
          >
            <button
              type="button"
              tabIndex={ctx.tabIndex}
              {...props}
              className={cn(
                props.className,
                "outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50",
              )}
            >
              @{node.username}
            </button>
          </ProfileCard>
        );
      }
      case "link": {
        const card = cardFor(node.url, key, ctx);
        if (card) return card;
        // A bare path names no document here, or is a second link to a
        // carded one: it stays text.
        if (node.url.startsWith("/")) return node.url;
        return <BodyLink key={key} url={node.url} tabIndex={ctx.tabIndex} />;
      }
      case "named":
        // The card's title is server truth; the label is the sender's claim.
        return (
          cardFor(node.url, key, ctx) ?? (
            <NamedLink
              key={key}
              url={node.url}
              label={node.label}
              tabIndex={ctx.tabIndex}
            />
          )
        );
      case "emoji": {
        const emoji = ctx.emoji.byName.get(node.name);
        // A name the workspace lacks (never added, or deleted) stays text.
        if (!emoji) return `:${node.name}:`;
        return (
          <CustomEmojiImage
            key={key}
            emoji={emoji}
            // Jumbo matches the large Unicode glyphs' 2.5rem line.
            className={
              ctx.jumbo
                ? "size-10 align-top"
                : "size-[1.375em] align-[-0.3em]"
            }
          />
        );
      }
      case "strong":
        return (
          <strong key={key} className="font-semibold">
            {renderInlines(node.c, key, ctx)}
          </strong>
        );
      case "em":
        return (
          <em key={key} className="italic">
            {renderInlines(node.c, key, ctx)}
          </em>
        );
      case "strike":
        return (
          <s key={key} className="line-through">
            {renderInlines(node.c, key, ctx)}
          </s>
        );
    }
  });
}

const TEXT_CLASS = "whitespace-pre-wrap break-words";

function renderList(
  list: ListBlock,
  key: string,
  depth: number,
  ctx: RenderContext,
): ReactNode {
  const className = cn(
    "my-0.5 pl-4 @md/body:pl-5",
    list.ordered
      ? "list-decimal"
      : depth === 0
        ? "list-disc"
        : "list-[circle]",
  );
  const items = list.items.map((item, i) => (
    <li key={i} className={TEXT_CLASS}>
      {renderInlines(item.c, `${key}.${i}`, ctx)}
      {item.children &&
        renderList(item.children, `${key}.${i}.c`, depth + 1, ctx)}
    </li>
  ));
  return list.ordered ? (
    <ol key={key} start={list.start} className={className}>
      {items}
    </ol>
  ) : (
    <ul key={key} className={className}>
      {items}
    </ul>
  );
}

function renderBlock(
  block: Block,
  key: string,
  ctx: RenderContext,
  suffix: ReactNode,
): ReactNode {
  switch (block.t) {
    case "para":
      return (
        <p key={key} className={TEXT_CLASS}>
          {renderInlines(block.c, key, ctx)}
          {suffix}
        </p>
      );
    case "boldline":
      return (
        <p key={key} className={TEXT_CLASS}>
          <strong className="font-semibold">
            {renderInlines(block.c, key, ctx)}
          </strong>
          {suffix}
        </p>
      );
    case "quote":
      return (
        <blockquote
          key={key}
          className={cn(TEXT_CLASS, "border-l border-muted-foreground/40 pl-3")}
        >
          {renderInlines(block.c, key, ctx)}
        </blockquote>
      );
    case "fence":
      return (
        <CodeBlock
          key={key}
          code={block.v}
          lang={block.lang}
          tabbable={ctx.tabbable}
        />
      );
    case "list":
      return renderList(block, key, 0, ctx);
  }
}

interface MessageBodyProps {
  body: string;
  /** The reader: a mention of them is marked as theirs. */
  me?: number;
  /**
   * False keeps the body's links out of the tab order — the log is one tab
   * stop, and only the message it rests on is tabbable inside.
   */
  tabbable?: boolean;
  /** The message's document refs: a link naming one renders as a card. */
  refs?: ChatDocumentRefDto[];
  /** The channel a card's document should open its chat panel on. */
  channelId?: string;
  /** The workspace whose people a mention's profile card shows. */
  workspaceId?: string;
  /**
   * Trailing text such as "(edited)": inline at the end of the last
   * paragraph, or on its own line after a trailing block.
   */
  suffix?: ReactNode;
}

/**
 * A chat message body, rendered from Slack-style markdown
 * (`docs/design/chat-markdown.md`): `*bold*`, `_italic_`, `~strike~`,
 * code spans and fenced blocks, `>` quotes, lists, `#` lines as bold lines,
 * `@[username](id)` tokens as mention chips and links — this app's own open
 * in place, others in a new tab. A link the server resolved to a document of
 * this workspace (`refs`) renders as a document card. Everything renders as
 * text nodes and a closed set of elements; nothing in a body becomes markup.
 *
 * A mention is a neutral chip, and the reader's own is the butter selected
 * wash: syrup already marks the "New messages" divider, the unread badges
 * and Send. A body past twelve lines collapses behind "Show more": a
 * paragraph-only body by `line-clamp-12`, one with other blocks (where
 * line-clamp is unreliable across engines) by height.
 */
export function MessageBody({
  body,
  me,
  tabbable = true,
  refs,
  channelId,
  workspaceId,
  suffix,
}: MessageBodyProps) {
  const tabIndex = tabbable ? undefined : -1;
  const blocks = useMemo(() => parseChatMarkdown(body), [body]);
  const links = useMemo(() => blocksLinks(blocks), [blocks]);
  const emoji = useCustomEmoji(workspaceId);
  const jumbo = useMemo(
    () => jumbomojiCount(blocks, (name) => emoji.byName.has(name)) > 0,
    [blocks, emoji],
  );
  // A picture ref draws as its image after the body (`message-images.tsx`),
  // so its link here stays the plain link it would be without a card.
  const refMap = new Map(
    (refs ?? []).filter((r) => !isPictureRef(r)).map((r) => [r.documentId, r]),
  );
  // Tokens carry the id as text.
  const self = me === undefined ? null : String(me);
  // `@channel` / `@here` address every member of the channel.
  const addressed = useBroadcastAddressesReader(channelId);
  const ctx: RenderContext = {
    tabIndex,
    tabbable,
    refs: refMap,
    channelId,
    workspaceId,
    me,
    isSelf: (userId) =>
      userId === self || (addressed && isBroadcastId(userId)),
    cardAt: pickCards(links, refMap),
    seen: new Map(),
    emoji,
    jumbo,
  };
  const paragraphOnly = blocks.length === 1 && blocks[0].t === "para";
  const ref = useRef<HTMLDivElement & HTMLParagraphElement>(null);
  const [overflows, setOverflows] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // A code block is taller than its lines (padding, the language label), so
  // each fence counts for a little more.
  const fences = blocks.filter((b) => b.t === "fence").length;
  const measured =
    body.length >= MEASURE_MIN_CHARS ||
    body.split("\n").length + 2 * fences > COLLAPSED_LINES;
  const clamped = measured && !expanded;

  // Measured while clamped: a clamped box whose content is taller than it
  // is cut off. Re-measured as the column's width changes.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !measured || expanded) return;
    const measure = () => setOverflows(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [body, measured, expanded]);

  const last = blocks[blocks.length - 1];
  if (picturesOnly(blocks, refs)) {
    return suffix ? <span className="basis-full">{suffix}</span> : null;
  }
  const inlineSuffix =
    suffix && (last?.t === "para" || last?.t === "boldline");
  const trailing = inlineSuffix ? <> {suffix}</> : null;

  return (
    <>
      <div
        ref={paragraphOnly ? undefined : ref}
        className={cn(
          "@container/body min-w-0 basis-full space-y-1 text-sm text-foreground",
          !paragraphOnly && clamped && "max-h-60 overflow-hidden",
        )}
      >
        {paragraphOnly ? (
          <p
            ref={ref}
            data-jumbomoji={jumbo || undefined}
            className={cn(
              TEXT_CLASS,
              clamped && "line-clamp-12",
              // One to three emoji and nothing else are drawn large, as in
              // Slack; "(edited)" keeps its own size beside them.
              jumbo && "text-[2rem] leading-10",
            )}
          >
            {renderInlines((blocks[0] as { c: Inline[] }).c, "0", ctx)}
            {trailing}
          </p>
        ) : (
          blocks.map((block, i) =>
            renderBlock(
              block,
              String(i),
              ctx,
              i === blocks.length - 1 ? trailing : null,
            ),
          )
        )}
        {suffix && !inlineSuffix && <p>{suffix}</p>}
      </div>
      {measured && (overflows || expanded) && (
        <button
          type="button"
          tabIndex={tabIndex}
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="mt-0.5 basis-full rounded-sm text-left text-xs font-medium text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:min-h-11"
        >
          {expanded
            ? messageMessages().body.showLess
            : messageMessages().body.showMore}
        </button>
      )}
    </>
  );
}
