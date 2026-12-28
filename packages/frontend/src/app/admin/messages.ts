import { defineMessages } from "@wafflebase/core/i18n";

/** `/admin/accounts`, where a server admin suspends accounts. */
export const accountsAdminMessages = defineMessages({
  en: {
    notAdmin: "Not an admin",
    allowlistOnly:
      "Managing accounts is limited to the accounts named in this deployment's admin allowlist.",
    loadFailed: "Couldn't load the accounts",
    tryAgain: "Try again",
    title: "Accounts",
    subtitle:
      "Suspend an account to sign it out everywhere and stop its API keys and bots. Nothing is deleted, and you can restore it at any time.",
    downloadLog: "Download server log",
    logHint: "Sign-ups, suspensions, and deleted workspaces, as CSV.",
    logTruncated:
      "The file holds the 50,000 newest events. Use the admin API with a date range to get older ones.",
    logFailed: "Couldn't download the server log. Try again.",
    searchLabel: "Search by name or email",
    search: "Search",
    suspendedHeading: "Suspended accounts",
    resultsHeading: (query: string) => `Accounts matching “${query}”`,
    noneSuspended: "No account is suspended. Search to find one.",
    noneFound: "No account matches.",
    limited: (count: number) =>
      `Showing the first ${count}. Search for more of the name to narrow it down.`,
    suspendedSince: (when: string) => `Suspended ${when}`,
    you: "You",
    suspend: "Suspend",
    restore: "Restore",
    confirmTitle: (name: string) => `Suspend ${name}?`,
    confirmBody: (email: string) =>
      `${email} is signed out everywhere at once and can't sign in until you restore the account. API keys, connected apps and bots they own stop working. Their documents stay where they are. Restoring the account makes sign-ins and API keys that haven't expired work again.`,
    cancel: "Cancel",
    suspended: (name: string) => `${name} is suspended`,
    restored: (name: string) => `${name} is restored`,
    changeFailed: "Couldn't change the account. Try again.",
  },
  ko: {
    notAdmin: "관리자가 아닙니다",
    allowlistOnly:
      "계정 관리는 이 배포의 관리자 허용 목록에 있는 계정만 할 수 있습니다.",
    loadFailed: "계정을 불러오지 못했습니다",
    tryAgain: "다시 시도",
    title: "계정",
    subtitle:
      "계정을 정지하면 모든 곳에서 로그아웃되고 API 키와 봇이 중지됩니다. 삭제되는 것은 없으며 언제든지 복원할 수 있습니다.",
    downloadLog: "서버 로그 다운로드",
    logHint: "가입, 계정 정지, 삭제된 워크스페이스 기록을 CSV로 받습니다.",
    logTruncated:
      "최신 기록 50,000건만 담았습니다. 이전 기록은 관리자 API에서 기간을 지정해 받으세요.",
    logFailed: "서버 로그를 다운로드하지 못했습니다. 다시 시도하세요.",
    searchLabel: "이름 또는 이메일로 검색",
    search: "검색",
    suspendedHeading: "정지된 계정",
    resultsHeading: (query: string) => `“${query}” 검색 결과`,
    noneSuspended: "정지된 계정이 없습니다. 검색하여 계정을 찾으세요.",
    noneFound: "일치하는 계정이 없습니다.",
    limited: (count: number) =>
      `처음 ${count}개만 표시합니다. 이름을 더 입력하여 범위를 좁히세요.`,
    suspendedSince: (when: string) => `${when} 정지됨`,
    you: "나",
    suspend: "정지",
    restore: "복원",
    confirmTitle: (name: string) => `${name} 계정을 정지할까요?`,
    confirmBody: (email: string) =>
      `${email} 계정은 즉시 모든 곳에서 로그아웃되며 복원할 때까지 로그인할 수 없습니다. 이 사용자의 API 키, 연결된 앱, 봇도 중지됩니다. 문서는 그대로 유지됩니다. 복원하면 만료되지 않은 로그인과 API 키가 다시 작동합니다.`,
    cancel: "취소",
    suspended: (name: string) => `${name} 계정을 정지했습니다`,
    restored: (name: string) => `${name} 계정을 복원했습니다`,
    changeFailed: "계정을 변경하지 못했습니다. 다시 시도하세요.",
  },
});
