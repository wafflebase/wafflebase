import { defineMessages } from "@wafflebase/core/i18n";

/** The header notification bell and its dropdown. */
export const notificationsMessages = defineMessages({
  en: {
    title: "Notifications",
    bellUnread: (n: number) => `Notifications (${n} unread)`,
    unread: "Unread",
    markAllRead: "Mark all read",
    loading: "Loading…",
    loadFailed: "Couldn't load notifications.",
    empty: "You are all caught up.",
    loadMore: "Load more",
    loadMoreFailed: "Couldn't load more. Try again",
  },
  ko: {
    title: "알림",
    bellUnread: (n: number) => `알림 (읽지 않음 ${n}개)`,
    unread: "읽지 않음",
    markAllRead: "모두 읽음으로 표시",
    loading: "불러오는 중…",
    loadFailed: "알림을 불러오지 못했습니다.",
    empty: "새 알림이 없습니다.",
    loadMore: "더 보기",
    loadMoreFailed: "더 불러오지 못했습니다. 다시 시도하세요",
  },
});
