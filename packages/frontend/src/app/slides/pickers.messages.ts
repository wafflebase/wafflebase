import { defineMessages } from "@wafflebase/core/i18n";

/**
 * The themed color and font pickers, and the theme color role names they
 * share with the theme builder.
 */
export const pickersMessages = defineMessages({
  en: {
    color: {
      group: "Color picker",
      noFill: "No fill",
      theme: "Theme",
      recent: "Recent",
      recentColor: (hex: string) => `Recent color ${hex}`,
      standard: "Standard",
      standardColor: (hex: string) => `Color ${hex}`,
      custom: "Custom",
      customColor: "Custom color",
      transparency: "Transparency",
    },
    font: {
      group: "Font picker",
      themeFonts: "Theme fonts",
      heading: "Heading",
      headingFont: "Heading font",
      body: "Body",
      bodyFont: "Body font",
      system: "System",
    },
    colorRoles: {
      text: "Text",
      background: "Background",
      textSecondary: "Text 2",
      backgroundAlt: "Background 2",
      accent1: "Accent 1",
      accent2: "Accent 2",
      accent3: "Accent 3",
      accent4: "Accent 4",
      accent5: "Accent 5",
      accent6: "Accent 6",
      hyperlink: "Link",
      visitedHyperlink: "Visited link",
    },
  },
  ko: {
    color: {
      group: "색상 선택",
      noFill: "채우기 없음",
      theme: "테마",
      recent: "최근 사용",
      recentColor: (hex: string) => `최근 사용 색상 ${hex}`,
      standard: "기본",
      standardColor: (hex: string) => `색상 ${hex}`,
      custom: "맞춤",
      customColor: "맞춤 색상",
      transparency: "투명도",
    },
    font: {
      group: "글꼴 선택",
      themeFonts: "테마 글꼴",
      heading: "제목",
      headingFont: "제목 글꼴",
      body: "본문",
      bodyFont: "본문 글꼴",
      system: "시스템",
    },
    colorRoles: {
      text: "텍스트",
      background: "배경",
      textSecondary: "텍스트 2",
      backgroundAlt: "배경 2",
      accent1: "강조 1",
      accent2: "강조 2",
      accent3: "강조 3",
      accent4: "강조 4",
      accent5: "강조 5",
      accent6: "강조 6",
      hyperlink: "링크",
      visitedHyperlink: "방문한 링크",
    },
  },
});
