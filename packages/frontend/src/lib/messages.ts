import { defineMessages } from "@wafflebase/core/i18n";

/** Shared helpers' strings: compact relative times. */
export const libMessages = defineMessages({
  en: {
    justNow: "just now",
    minutesAgo: (n: number) => `${n}m ago`,
    hoursAgo: (n: number) => `${n}h ago`,
    yesterday: "yesterday",
    daysAgo: (n: number) => `${n}d ago`,
  },
  ko: {
    justNow: "방금",
    minutesAgo: (n: number) => `${n}분 전`,
    hoursAgo: (n: number) => `${n}시간 전`,
    yesterday: "어제",
    daysAgo: (n: number) => `${n}일 전`,
  },
});
