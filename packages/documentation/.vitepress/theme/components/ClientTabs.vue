<script setup lang="ts">
// Tabs for prose that differs per client (VitePress's `::: code-group` only
// takes code blocks). Each tab is a named slot holding ordinary Markdown:
//
//   <ClientTabs :tabs="[{ id: 'claude', label: 'Claude' }, ...]">
//   <template #claude>
//
//   ## Connect Claude
//   ...
//   </template>
//   </ClientTabs>
//
// Every panel is rendered (v-show), so search, the outline, and readers with
// no JavaScript still get all of it, and headings keep their anchors. A link
// to a heading inside a hidden panel (`#connect-chatgpt`) opens that tab.
import { getScrollOffset, useData } from "vitepress";
import { nextTick, onBeforeUnmount, onMounted, ref, useId } from "vue";

const props = defineProps<{ tabs: { id: string; label: string }[] }>();

const { lang } = useData();
const uid = useId();
const active = ref(props.tabs[0]?.id ?? "");
const panels = ref<Record<string, HTMLElement | null>>({});
const buttons = ref<Record<string, HTMLElement | null>>({});

const tabId = (id: string) => `${uid}-tab-${id}`;
const panelId = (id: string) => `${uid}-panel-${id}`;

function select(id: string, focus = false) {
  active.value = id;
  if (focus) buttons.value[id]?.focus();
}

function onKeydown(event: KeyboardEvent, index: number) {
  const last = props.tabs.length - 1;
  const next =
    event.key === "ArrowRight"
      ? index === last ? 0 : index + 1
      : event.key === "ArrowLeft"
        ? index === 0 ? last : index - 1
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? last
            : -1;
  if (next < 0) return;
  event.preventDefault();
  select(props.tabs[next].id, true);
}

// Open the tab that holds the URL's target heading, then scroll to it: the
// router's own jump aimed at a hidden element. Wait a frame so ours lands
// after that one, and leave room for the fixed nav as the router does.
async function revealHash() {
  const hash = decodeURIComponent(window.location.hash.slice(1));
  if (!hash) return;
  const target = document.getElementById(hash);
  if (!target) return;
  const owner = props.tabs.find((tab) => panels.value[tab.id]?.contains(target));
  if (!owner || owner.id === active.value) return;
  active.value = owner.id;
  await nextTick();
  requestAnimationFrame(() => {
    const top = target.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: top - getScrollOffset() - 8 });
  });
}

onMounted(() => {
  revealHash();
  window.addEventListener("hashchange", revealHash);
});
onBeforeUnmount(() => window.removeEventListener("hashchange", revealHash));
</script>

<template>
  <div class="client-tabs">
    <div class="tablist" role="tablist" :aria-label="lang === 'ko' ? 'AI 클라이언트 고르기' : 'Choose your AI client'">
      <button
        v-for="(tab, index) in tabs"
        :id="tabId(tab.id)"
        :key="tab.id"
        :ref="(el) => (buttons[tab.id] = el as HTMLElement | null)"
        type="button"
        role="tab"
        class="tab"
        :aria-selected="active === tab.id"
        :aria-controls="panelId(tab.id)"
        :tabindex="active === tab.id ? 0 : -1"
        @click="select(tab.id)"
        @keydown="onKeydown($event, index)"
      >
        {{ tab.label }}
      </button>
    </div>
    <div
      v-for="tab in tabs"
      v-show="active === tab.id"
      :id="panelId(tab.id)"
      :key="tab.id"
      :ref="(el) => (panels[tab.id] = el as HTMLElement | null)"
      class="panel"
      role="tabpanel"
      :aria-labelledby="tabId(tab.id)"
      tabindex="0"
    >
      <slot :name="tab.id" />
    </div>
  </div>
</template>

<style scoped>
.client-tabs {
  margin: 28px 0 8px;
}

/*
 * The bar scrolls sideways rather than wrapping on a phone. That clips
 * overflow, so the top and side padding leave room for the focus ring.
 */
.tablist {
  display: flex;
  gap: 4px;
  padding: 4px 4px 0;
  overflow-x: auto;
  border-bottom: 1px solid var(--vp-c-divider);
  scrollbar-width: none;
}

.tab {
  flex: none;
  position: relative;
  padding: 10px 12px 11px;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--vp-c-text-2);
  white-space: nowrap;
  transition: color 0.2s ease-out;
}

.tab:hover {
  color: var(--vp-c-text-1);
}

/* The selected tab sits on the rule as a 2px syrup underline. */
.tab[aria-selected="true"] {
  color: var(--vp-c-text-1);
}

.tab[aria-selected="true"]::after {
  content: "";
  position: absolute;
  right: 8px;
  bottom: -1px;
  left: 8px;
  height: 2px;
  border-radius: 2px;
  background: var(--vp-c-brand-1);
}

.tab:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

.panel {
  padding-top: 4px;
}

.panel:focus-visible {
  outline-offset: 4px;
  border-radius: 4.8px;
}

/*
 * On a phone the bar runs to the screen edges (the doc's 24px gutter) and
 * the tabs tighten, so all four labels fit at 393px without scrolling.
 */
@media (max-width: 639px) {
  .tablist {
    gap: 0;
    margin: 0 -24px;
    padding: 4px 12px 0;
  }

  .tab {
    padding-inline: 6px;
  }

  .tab[aria-selected="true"]::after {
    right: 2px;
    left: 2px;
  }
}

/* Each panel opens with its own H2: drop the page's section rule above it. */
.panel :slotted(h2:first-child) {
  margin-top: 20px;
  padding-top: 0;
  border-top: 0;
}
</style>
