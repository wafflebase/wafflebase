import { defineMessages, getLocale, type Locale } from '@wafflebase/core/i18n';
import type { PlaceholderType } from './element';

/**
 * Strings the slides data model produces: the ghost hints painted inside
 * empty placeholders (render-time only) and the defaults written into a new
 * deck — built-in layout names and the untitled deck title — which are
 * content, produced once in the creator's locale (docs/design/i18n.md
 * § Persisted defaults).
 */
export const slidesModelMessages = defineMessages<{
  placeholderHints: Record<PlaceholderType, string>;
  layoutNames: Record<string, string>;
  untitledPresentation: string;
}>({
  en: {
    placeholderHints: {
      title: 'Click to add title',
      subtitle: 'Click to add subtitle',
      body: 'Click to add text',
      caption: 'Click to add caption',
      'big-number': 'Click to add number',
    },
    layoutNames: {
      blank: 'Blank',
      'title-slide': 'Title slide',
      'section-header': 'Section header',
      'title-body': 'Title and body',
      'title-two-columns': 'Title and two columns',
      'title-only': 'Title only',
      'one-column-text': 'One column text',
      'main-point': 'Main point',
      'section-title-description': 'Section title and description',
      caption: 'Caption',
      'big-number': 'Big number',
      quote: 'Quote',
      'image-text': 'Image and text',
    },
    untitledPresentation: 'Untitled presentation',
  },
  ko: {
    placeholderHints: {
      title: '클릭하여 제목 추가',
      subtitle: '클릭하여 부제목 추가',
      body: '클릭하여 텍스트 추가',
      caption: '클릭하여 캡션 추가',
      'big-number': '클릭하여 숫자 추가',
    },
    layoutNames: {
      blank: '빈 슬라이드',
      'title-slide': '제목 슬라이드',
      'section-header': '섹션 머리글',
      'title-body': '제목 및 본문',
      'title-two-columns': '제목 및 2단',
      'title-only': '제목만',
      'one-column-text': '1단 텍스트',
      'main-point': '요점',
      'section-title-description': '섹션 제목 및 설명',
      caption: '캡션',
      'big-number': '큰 숫자',
      quote: '인용구',
      'image-text': '이미지 및 텍스트',
    },
    untitledPresentation: '제목 없는 프레젠테이션',
  },
});

/**
 * The title a new deck is created with, in `locale` (the UI locale by
 * default). Written once at creation; never retranslated.
 */
export function defaultPresentationTitle(locale: Locale = getLocale()): string {
  return slidesModelMessages.in(locale).untitledPresentation;
}
