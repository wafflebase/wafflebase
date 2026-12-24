import { defineMessages } from '@wafflebase/core/i18n';

/** Text the slide renderer paints onto the canvas itself. */
export const slidesCanvasMessages = defineMessages({
  en: {
    imageUnavailable: 'Image unavailable',
    /** Legend fallback for an unnamed pie slice (1-based). */
    slice: (n: number) => `Slice ${n}`,
    /** Legend fallback for an unnamed chart series (1-based). */
    series: (n: number) => `Series ${n}`,
    /** Legend of a waterfall chart. */
    rise: 'Increase',
    fall: 'Decrease',
    total: 'Total',
    /** What the second pie of a pie of pie adds up to. */
    other: 'Other',
    /** Captions of an axis in display units; those without a name say `x 10000`. */
    units: { hundreds: 'Hundreds', thousands: 'Thousands', millions: 'Millions', billions: 'Billions', trillions: 'Trillions' },
    /** Legend entry of an unnamed trend line, after what it follows. */
    trend: {
      linear: (s: string) => `Linear (${s})`,
      log: (s: string) => `Log. (${s})`,
      exp: (s: string) => `Expon. (${s})`,
      power: (s: string) => `Power (${s})`,
      poly: (s: string) => `Poly. (${s})`,
      movingAvg: (s: string, n: number) => `${n} per. Mov. Avg. (${s})`,
    },
  },
  ko: {
    imageUnavailable: '이미지를 표시할 수 없음',
    slice: (n: number) => `조각 ${n}`,
    series: (n: number) => `계열 ${n}`,
    rise: '증가',
    fall: '감소',
    total: '합계',
    other: '기타',
    units: { hundreds: '백', thousands: '천', millions: '백만', billions: '십억', trillions: '조' },
    trend: {
      linear: (s: string) => `선형 (${s})`,
      log: (s: string) => `로그 (${s})`,
      exp: (s: string) => `지수 (${s})`,
      power: (s: string) => `거듭제곱 (${s})`,
      poly: (s: string) => `다항식 (${s})`,
      movingAvg: (s: string, n: number) => `${n} 구간 이동 평균 (${s})`,
    },
  },
});
