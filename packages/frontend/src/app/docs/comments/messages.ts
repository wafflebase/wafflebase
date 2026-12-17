import { defineMessages } from "@wafflebase/core/i18n";

/** Docs comment overlays: the thread popover and the Insert comment row. */
export const docsCommentsMessages = defineMessages({
  en: {
    thread: "Comment thread",
    insertComment: "Insert comment",
    staleAnchor:
      "That text was changed by a collaborator. Try selecting the text again.",
  },
  ko: {
    thread: "댓글 스레드",
    insertComment: "댓글 삽입",
    staleAnchor:
      "다른 사용자가 해당 텍스트를 변경했습니다. 텍스트를 다시 선택하세요.",
  },
});
