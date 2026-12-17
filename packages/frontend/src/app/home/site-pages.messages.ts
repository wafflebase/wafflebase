import { defineMessages } from "@wafflebase/core/i18n";

/**
 * Link labels for the static privacy, terms and support pages. Its own table
 * because the login page links them too, and it should not pull in the
 * landing page's strings.
 */
export const sitePagesMessages = defineMessages({
  en: {
    privacy: "Privacy",
    terms: "Terms",
    support: "Support",
  },
  ko: {
    privacy: "개인정보처리방침",
    terms: "이용약관",
    support: "지원",
  },
});
