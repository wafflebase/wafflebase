import { defineMessages } from '@wafflebase/core/i18n';

/** Text the slide renderer paints onto the canvas itself. */
export const slidesCanvasMessages = defineMessages({
  en: {
    imageUnavailable: 'Image unavailable',
    /** Legend fallback for an unnamed pie slice (1-based). */
    slice: (n: number) => `Slice ${n}`,
    /** Legend fallback for an unnamed chart series (1-based). */
    series: (n: number) => `Series ${n}`,
  },
  ko: {
    imageUnavailable: '이미지를 표시할 수 없음',
    slice: (n: number) => `조각 ${n}`,
    series: (n: number) => `계열 ${n}`,
  },
});
