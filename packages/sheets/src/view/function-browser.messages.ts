import { defineMessages } from '@wafflebase/core/i18n';

/**
 * UI text for the function browser dialog. Function descriptions, category
 * names and argument names come from `functionCatalogMessages`.
 */
export const functionBrowserMessages = defineMessages({
  en: {
    title: 'Functions',
    close: 'Close',
    searchPlaceholder: 'Search by name or description',
    noMatches: 'No matching functions',
    summary: (functions: number, categories: number) =>
      `${functions === 1 ? '1 function' : `${functions} functions`} in ${
        categories === 1 ? '1 category' : `${categories} categories`
      }`,
  },
  ko: {
    title: '함수',
    close: '닫기',
    searchPlaceholder: '이름 또는 설명으로 검색',
    noMatches: '일치하는 함수가 없습니다',
    summary: (functions: number, categories: number) =>
      `${categories}개 카테고리의 함수 ${functions}개`,
  },
});
