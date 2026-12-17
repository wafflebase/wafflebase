import { defineMessages } from '@wafflebase/core/i18n';

/**
 * Model-level text: data-validation phrases, number-format menu labels, and
 * the defaults written into documents (tab names, pivot headers). Persisted
 * defaults are produced once in the creator's locale and stored as text; see
 * docs/design/i18n.md.
 */
export const sheetsModelMessages = defineMessages({
  en: {
    tabs: {
      sheet: (n: number) => `Sheet${n}`,
      sheetFallback: 'Sheet',
      copyOf: (name: string) => `${name} (copy)`,
      dataSourceFallback: 'DataSource',
      lakehouseFallback: 'Lakehouse',
    },
    pivot: {
      grandTotal: 'Grand Total',
      aggregateOf: (aggregation: string, label: string) =>
        `${aggregation} of ${label}`,
    },
    formats: {
      plain: 'Plain text',
      number: 'Number',
      percent: 'Percent',
      scientific: 'Scientific',
      accounting: 'Accounting',
      financial: 'Financial',
      currency: 'Currency',
      currencyIn: (code: string) => `Currency (${code})`,
      currencyRounded: 'Currency rounded',
      currencyRoundedIn: (code: string) => `Currency rounded (${code})`,
      date: 'Date',
      time: 'Time',
      datetime: 'Date time',
    },
    /** Phrases completing "<value> …" in validation messages. */
    validation: {
      date: {
        valid: 'must be a valid date',
        equals: (a: string) => `must be ${a}`,
        before: (a: string) => `must be before ${a}`,
        onOrBefore: (a: string) => `must be on or before ${a}`,
        after: (a: string) => `must be after ${a}`,
        onOrAfter: (a: string) => `must be on or after ${a}`,
        between: (lo: string, hi: string) => `must be between ${lo} and ${hi}`,
        notBetween: (lo: string, hi: string) =>
          `must not be between ${lo} and ${hi}`,
      },
      number: {
        valid: 'must be a number',
        equals: (a: string) => `must equal ${a}`,
        notEquals: (a: string) => `must not equal ${a}`,
        greater: (a: string) => `must be greater than ${a}`,
        greaterEq: (a: string) => `must be greater than or equal to ${a}`,
        less: (a: string) => `must be less than ${a}`,
        lessEq: (a: string) => `must be less than or equal to ${a}`,
        between: (lo: string, hi: string) => `must be between ${lo} and ${hi}`,
        notBetween: (lo: string, hi: string) =>
          `must not be between ${lo} and ${hi}`,
      },
      text: {
        email: 'must be a valid email',
        url: 'must be a valid URL',
        invalid: 'is not valid',
        contains: (s: string) => `must contain "${s}"`,
        notContains: (s: string) => `must not contain "${s}"`,
        equals: (s: string) => `must be exactly "${s}"`,
      },
    },
  },
  ko: {
    tabs: {
      sheet: (n: number) => `시트${n}`,
      sheetFallback: '시트',
      copyOf: (name: string) => `${name} 사본`,
      dataSourceFallback: '데이터 소스',
      lakehouseFallback: '레이크하우스',
    },
    pivot: {
      grandTotal: '총계',
      aggregateOf: (aggregation: string, label: string) =>
        `${label}의 ${aggregation}`,
    },
    formats: {
      plain: '일반 텍스트',
      number: '숫자',
      percent: '퍼센트',
      scientific: '지수',
      accounting: '회계',
      financial: '재무',
      currency: '통화',
      currencyIn: (code: string) => `통화(${code})`,
      currencyRounded: '통화 반올림',
      currencyRoundedIn: (code: string) => `통화 반올림(${code})`,
      date: '날짜',
      time: '시간',
      datetime: '날짜 및 시간',
    },
    validation: {
      date: {
        valid: '올바른 날짜여야 합니다',
        equals: (a: string) => `${a} 날짜여야 합니다`,
        before: (a: string) => `${a}보다 이른 날짜여야 합니다`,
        onOrBefore: (a: string) => `${a} 또는 그 이전 날짜여야 합니다`,
        after: (a: string) => `${a}보다 늦은 날짜여야 합니다`,
        onOrAfter: (a: string) => `${a} 또는 그 이후 날짜여야 합니다`,
        between: (lo: string, hi: string) =>
          `${lo}에서 ${hi} 사이의 날짜여야 합니다`,
        notBetween: (lo: string, hi: string) =>
          `${lo}에서 ${hi} 사이가 아닌 날짜여야 합니다`,
      },
      number: {
        valid: '숫자여야 합니다',
        equals: (a: string) => `${a}과(와) 같아야 합니다`,
        notEquals: (a: string) => `${a}과(와) 달라야 합니다`,
        greater: (a: string) => `${a}보다 커야 합니다`,
        greaterEq: (a: string) => `${a} 이상이어야 합니다`,
        less: (a: string) => `${a}보다 작아야 합니다`,
        lessEq: (a: string) => `${a} 이하여야 합니다`,
        between: (lo: string, hi: string) => `${lo}에서 ${hi} 사이여야 합니다`,
        notBetween: (lo: string, hi: string) =>
          `${lo}에서 ${hi} 사이가 아니어야 합니다`,
      },
      text: {
        email: '올바른 이메일 주소여야 합니다',
        url: '올바른 URL이어야 합니다',
        invalid: '올바르지 않은 값입니다',
        contains: (s: string) => `"${s}"을(를) 포함해야 합니다`,
        notContains: (s: string) => `"${s}"을(를) 포함하지 않아야 합니다`,
        equals: (s: string) => `"${s}"와(과) 정확히 일치해야 합니다`,
      },
    },
  },
});
