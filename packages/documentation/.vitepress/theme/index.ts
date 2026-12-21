import { h } from "vue";
import type { Theme } from "vitepress";
import DefaultTheme from "vitepress/theme";
import PageActions from "./components/PageActions.vue";
import "./style.css";

export default {
  extends: DefaultTheme,
  // Page actions (copy Markdown, open in an assistant) sit above every doc
  // page's content. `doc-before` renders only in the doc layout, so the home
  // page never gets them; the component hides itself on unlisted pages.
  Layout: () => h(DefaultTheme.Layout, null, { "doc-before": () => h(PageActions) }),
} satisfies Theme;
