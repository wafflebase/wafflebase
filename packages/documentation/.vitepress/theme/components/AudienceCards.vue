<script setup lang="ts">
// The docs landing's four entry points, one per audience. The data lives in
// `audiences.mjs` so llms.mjs can write the same links into the landing's
// Markdown copy, and scripts/test/docs-llms.test.mjs checks that each one
// names a page (VitePress's dead-link check does not see component hrefs).
import { computed } from "vue";
import { useData, withBase } from "vitepress";

import { audiencePaths } from "../audiences.mjs";

const { lang } = useData();
const paths = computed(() => audiencePaths(lang.value));
const label = computed(() =>
  lang.value === "ko" ? "시작할 곳 고르기" : "Choose where to start",
);
</script>

<template>
  <nav class="audiences" :aria-label="label">
    <section v-for="path in paths" :key="path.title" class="path">
      <h2 class="title">
        <a :href="withBase(path.href)">{{ path.title }}</a>
      </h2>
      <p class="summary">{{ path.summary }}</p>
      <ul class="links">
        <li v-for="link in path.links" :key="link.href">
          <a :href="withBase(link.href)">{{ link.text }}</a>
        </li>
      </ul>
    </section>
  </nav>
</template>

<style scoped>
/*
 * A ruled sheet, not four floating cards: one bordered panel split by
 * hairlines (the 1px gap shows the divider colour behind the cells), so the
 * four paths read as one table of contents.
 */
.audiences {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1px;
  margin: 28px 0 8px;
  border: 1px solid var(--vp-c-divider);
  /* VitePress custom blocks are 8px; the panel sits among them. */
  border-radius: 8px;
  overflow: hidden;
  background: var(--vp-c-divider);
}

.path {
  display: flex;
  flex-direction: column;
  padding: 20px 24px 22px;
  background: var(--vp-c-bg-alt);
}

/* Overrides `.vp-doc h2`: no rule above, no top margin, a smaller cut. */
.vp-doc .title {
  margin: 0;
  padding: 0;
  border-top: 0;
  font-size: 19px;
  line-height: 1.3;
  font-weight: 600;
  letter-spacing: -0.015em;
}

.vp-doc .title a {
  color: var(--vp-c-text-1);
  text-decoration: none;
}

.vp-doc .title a:hover {
  color: var(--vp-c-brand-1);
}

.vp-doc .summary {
  margin: 6px 0 14px;
  font-size: 14px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
}

.vp-doc .links {
  margin: auto 0 0;
  padding: 0;
  list-style: none;
  border-top: 1px solid var(--vp-c-divider);
}

.vp-doc .links li {
  margin: 0;
  border-bottom: 1px solid var(--vp-c-divider);
}

.vp-doc .links li:last-child {
  border-bottom: 0;
}

.vp-doc .links a {
  display: block;
  padding: 7px 0;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.45;
  color: var(--vp-c-brand-1);
  text-decoration: none;
}

.vp-doc .links a:hover {
  color: var(--vp-c-brand-2);
  text-decoration: underline;
  text-underline-offset: 3px;
}

@media (max-width: 639px) {
  .audiences {
    grid-template-columns: minmax(0, 1fr);
  }

  .path {
    padding: 18px 18px 16px;
  }
}
</style>
