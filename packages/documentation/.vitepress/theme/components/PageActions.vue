<script setup lang="ts">
// Page actions: copy this page's Markdown, open the Markdown, or hand the page
// to an AI assistant. The Markdown is the `.md` copy `.vitepress/llms.mjs`
// writes next to each listed page at build time, at `<base><relativePath>`.
//
// SSR-SAFE: nothing touches `window` or `document` outside event handlers and
// `onMounted`. The server renders the links with the public origin; the client
// swaps in its own origin after hydration.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useData, useRoute } from "vitepress";

const { page, frontmatter, site, lang } = useData();

const MESSAGES = {
  en: {
    prompt: (url: string) => `Read ${url} so I can ask questions about it.`,
    copy: "Copy page",
    copied: "Copied",
    copyFailed: "Copy failed",
    copiedStatus: "Page copied as Markdown",
    failedStatus: "Couldn't copy the page. Use View as Markdown instead.",
    more: "More ways to use this page",
    markdown: "View as Markdown",
    markdownHint: "This page as plain text",
    claude: "Open in Claude",
    chatgpt: "Open in ChatGPT",
    askHint: "Ask questions about this page",
    newTab: " (opens in a new tab)",
  },
  ko: {
    prompt: (url: string) => `${url} 문서를 읽어 줘. 이 문서에 대해 질문할게.`,
    copy: "페이지 복사",
    copied: "복사됨",
    copyFailed: "복사 실패",
    copiedStatus: "페이지를 Markdown으로 복사했습니다",
    failedStatus: "페이지를 복사하지 못했습니다. Markdown으로 보기를 사용하세요.",
    more: "이 페이지를 활용하는 다른 방법",
    markdown: "Markdown으로 보기",
    markdownHint: "이 페이지를 일반 텍스트로 봅니다",
    claude: "Claude에서 열기",
    chatgpt: "ChatGPT에서 열기",
    askHint: "이 페이지에 대해 질문합니다",
    newTab: " (새 탭에서 열림)",
  },
};
const t = computed(() => (lang.value === "ko" ? MESSAGES.ko : MESSAGES.en));
const route = useRoute();

const PUBLIC_ORIGIN = "https://wafflebase.io";
const origin = ref(PUBLIC_ORIGIN);

// Mirrors `isListed` in `.vitepress/llms.mjs`, which imports node:fs and so
// cannot load in the browser: an unlisted page has no `.md` copy to offer.
// The docs landing page is a front door of audience cards, not a page to hand
// an assistant, so it goes without too.
const visible = computed(() => {
  const fm = frontmatter.value;
  return !(
    page.value.isNotFound ||
    page.value.relativePath === "index.md" ||
    page.value.relativePath === "ko/index.md" ||
    fm.layout === "home" ||
    fm.search === false ||
    fm.draft === true ||
    fm.unlisted === true ||
    fm.llms === false
  );
});

const markdownPath = computed(() => `${site.value.base}${page.value.relativePath}`);
const markdownUrl = computed(() => `${origin.value}${markdownPath.value}`);
const prompt = computed(() => t.value.prompt(markdownUrl.value));
const claudeUrl = computed(
  () => `https://claude.ai/new?q=${encodeURIComponent(prompt.value)}`,
);
const chatgptUrl = computed(
  () => `https://chatgpt.com/?q=${encodeURIComponent(prompt.value)}`,
);

const open = ref(false);
const status = ref<"idle" | "copied" | "failed">("idle");
const announcement = ref("");
const root = ref<HTMLElement | null>(null);
const toggle = ref<HTMLButtonElement | null>(null);
const menu = ref<HTMLElement | null>(null);
let resetTimer: ReturnType<typeof setTimeout> | undefined;

/** The page's Markdown, or the rendered text when no `.md` copy is served. */
async function pageMarkdown(): Promise<string> {
  try {
    const response = await fetch(markdownPath.value, {
      headers: { Accept: "text/markdown, text/plain" },
    });
    const text = response.ok ? await response.text() : "";
    // A dev server or SPA fallback answers an unknown path with the HTML shell.
    if (text && !/^\s*<(!doctype|html)/i.test(text)) return text;
  } catch {
    // Offline or blocked: fall through to the rendered page.
  }
  const content = document.querySelector(".vp-doc");
  const body = content instanceof HTMLElement ? content.innerText.replace(/\u200b/g, "").trim() : "";
  return `Source: ${window.location.href}\n\n${body}\n`;
}

async function writeClipboard(): Promise<void> {
  // Safari drops the user gesture across an await, so hand it a pending
  // ClipboardItem where it can take one; elsewhere fetch, then write.
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    const blob = pageMarkdown().then((t) => new Blob([t], { type: "text/plain" }));
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
      return;
    } catch {
      // Older engines refuse a promise in ClipboardItem; retry with text.
    }
  }
  await navigator.clipboard.writeText(await pageMarkdown());
}

async function copyPage() {
  clearTimeout(resetTimer);
  try {
    await writeClipboard();
    status.value = "copied";
    announcement.value = t.value.copiedStatus;
  } catch {
    status.value = "failed";
    announcement.value = t.value.failedStatus;
  }
  resetTimer = setTimeout(() => {
    status.value = "idle";
    announcement.value = "";
  }, 2400);
}

const copyLabel = computed(() =>
  status.value === "copied"
    ? t.value.copied
    : status.value === "failed"
      ? t.value.copyFailed
      : t.value.copy,
);

async function setOpen(next: boolean, focusFirst = false) {
  open.value = next;
  if (next && focusFirst) {
    await nextTick();
    menu.value?.querySelector<HTMLElement>("a")?.focus();
  }
}

function onToggleKeydown(event: KeyboardEvent) {
  if (event.key === "ArrowDown") {
    event.preventDefault();
    setOpen(true, true);
  }
}

function onMenuKeydown(event: KeyboardEvent) {
  const items = [...(menu.value?.querySelectorAll<HTMLElement>("a") ?? [])];
  const index = items.indexOf(document.activeElement as HTMLElement);
  if (event.key === "Escape") {
    event.preventDefault();
    setOpen(false);
    toggle.value?.focus();
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    // With no item focused, Down starts at the first and Up at the last.
    const next = index === -1 ? (step === 1 ? 0 : items.length - 1) : index + step;
    items[(next + items.length) % items.length]?.focus();
  }
}

function onDocumentPointer(event: PointerEvent) {
  if (open.value && root.value && !root.value.contains(event.target as Node)) {
    setOpen(false);
  }
}

function onFocusOut(event: FocusEvent) {
  const next = event.relatedTarget as Node | null;
  if (open.value && next && root.value && !root.value.contains(next)) setOpen(false);
}

watch(
  () => route.path,
  () => {
    open.value = false;
    status.value = "idle";
    announcement.value = "";
  },
);

onMounted(() => {
  origin.value = window.location.origin;
  document.addEventListener("pointerdown", onDocumentPointer);
});

onBeforeUnmount(() => {
  clearTimeout(resetTimer);
  document.removeEventListener("pointerdown", onDocumentPointer);
});
</script>

<template>
  <div v-if="visible" ref="root" class="PageActions" @focusout="onFocusOut">
    <div class="group">
      <button
        type="button"
        class="button copy"
        :data-status="status"
        @click="copyPage"
      >
        <svg v-if="status === 'copied'" class="icon" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 8.5l3 3 6-7" />
        </svg>
        <svg v-else class="icon" viewBox="0 0 16 16" aria-hidden="true">
          <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
          <path d="M10.5 3.5v-.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h.5" />
        </svg>
        <span>{{ copyLabel }}</span>
      </button>
      <button
        ref="toggle"
        type="button"
        class="button toggle"
        :aria-expanded="open"
        aria-controls="page-actions-menu"
        :aria-label="t.more"
        @click="setOpen(!open)"
        @keydown="onToggleKeydown"
      >
        <svg class="icon chevron" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4 6l4 4 4-4" />
        </svg>
      </button>
    </div>

    <div
      v-show="open"
      id="page-actions-menu"
      ref="menu"
      class="menu"
      @keydown="onMenuKeydown"
    >
      <a class="item" :href="markdownPath" target="_blank" rel="noopener">
        <span class="label">{{ t.markdown }}<span class="vh">{{ t.newTab }}</span></span>
        <span class="hint">{{ t.markdownHint }}</span>
      </a>
      <a class="item" :href="claudeUrl" target="_blank" rel="noopener noreferrer">
        <span class="label">{{ t.claude }}<span class="vh">{{ t.newTab }}</span></span>
        <span class="hint">{{ t.askHint }}</span>
      </a>
      <a class="item" :href="chatgptUrl" target="_blank" rel="noopener noreferrer">
        <span class="label">{{ t.chatgpt }}<span class="vh">{{ t.newTab }}</span></span>
        <span class="hint">{{ t.askHint }}</span>
      </a>
    </div>

    <p class="vh" role="status" aria-live="polite">{{ announcement }}</p>
  </div>
</template>

<style scoped>
.PageActions {
  position: relative;
  display: flex;
  justify-content: flex-end;
  margin-bottom: 12px;
}

.group {
  display: inline-flex;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background-color: var(--vp-c-bg);
}

.button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 0 10px;
  border-radius: 7px;
  font-size: 13px;
  font-weight: 500;
  line-height: 1;
  color: var(--vp-c-text-2);
  transition:
    color 0.15s,
    background-color 0.15s;
}

.button:hover {
  color: var(--vp-c-text-1);
  background-color: var(--vp-c-bg-soft);
}

.copy {
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
  /* "Copy page" and "Copy failed" are the same width as "Copied" plus room. */
  min-width: 108px;
}

.copy[data-status="copied"] {
  color: var(--vp-c-tip-1);
}

.copy[data-status="failed"] {
  color: var(--vp-c-danger-1);
}

.toggle {
  padding: 0 8px;
  border-left: 1px solid var(--vp-c-divider);
  border-top-left-radius: 0;
  border-bottom-left-radius: 0;
}

.button:focus-visible {
  position: relative;
  z-index: 1;
}

.icon {
  width: 16px;
  height: 16px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.chevron {
  transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.toggle[aria-expanded="true"] .chevron {
  transform: rotate(180deg);
}

.menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: var(--vp-z-index-local-nav);
  width: 248px;
  max-width: calc(100vw - 48px);
  padding: 6px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  background-color: var(--vp-c-bg-elv);
  box-shadow: var(--vp-shadow-3);
}

.item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px;
  border-radius: 6px;
  text-decoration: none;
  transition: background-color 0.15s;
}

.item:hover,
.item:focus-visible {
  background-color: var(--vp-c-bg-soft);
}

.label {
  font-size: 14px;
  font-weight: 500;
  line-height: 20px;
  color: var(--vp-c-text-1);
}

.hint {
  font-size: 12px;
  line-height: 16px;
  color: var(--vp-c-text-2);
}

.vh {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
}

@media (prefers-reduced-motion: reduce) {
  .button,
  .item,
  .chevron {
    transition: none;
  }
}
</style>
