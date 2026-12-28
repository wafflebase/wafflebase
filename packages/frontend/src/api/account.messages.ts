import { defineMessages } from "@wafflebase/core/i18n";

/**
 * What a failed sign-out, account, connected-app, analytics-setting and moderation requests tells the user. These become `HttpError`
 * messages (the `assertOk` fallbacks and status overrides), so they reach
 * toasts and error states through `userFacingError` and `error.message`.
 * Called when the request fails, never at module scope.
 */
export const accountApiMessages = defineMessages({
  en: {
    // auth.ts
    signedOut: "Signed out",
    signOutFailed: "Couldn't sign out",
    // account.ts
    checkDeletionFailed: "Couldn't check what deleting your account affects",
    deleteAccountFailed: "Couldn't delete your account",
    // analytics.ts
    loadAnalyticsSettingFailed: "Couldn't load your analytics setting",
    changeAnalyticsSettingFailed: "Couldn't change your analytics setting",
    loadDocumentAnalyticsFailed: "Couldn't load analytics",
    // oauth.ts
    loadSignInRequestFailed: "Couldn't load this sign-in request",
    sendAnswerFailed: "Couldn't send your answer",
    loadConnectedAppsFailed: "Couldn't load your connected apps",
    disconnectAppFailed: "Couldn't disconnect the app",
    // onboarding-state.ts
    loadOnboardingFailed: "Couldn't load onboarding",
    // onboarding.ts
    saveChoiceFailed: "Couldn't save your choice",
    // moderation.ts
    sendReportFailed: "Couldn't send the report",
    loadYourReportsFailed: "Couldn't load your reports",
    loadAdminSummaryFailed: "Couldn't load the admin queues",
    loadAdminAccountsFailed: "Couldn't load the accounts",
    exportServerLogFailed: "Couldn't download the server log",
    exportServerLogBusy: "Too many downloads. Try again in a minute.",
    changeAdminAccountFailed: "Couldn't change the account",
    loadBlockedUsersFailed: "Couldn't load your blocked users",
    blockFailed: "Couldn't block this person",
    unblockFailed: "Couldn't unblock this person",
    loadReportsFailed: "Couldn't load the reports",
    resolveReportFailed: "Couldn't resolve the report",
  },
  ko: {
    // auth.ts
    signedOut: "로그아웃했습니다",
    signOutFailed: "로그아웃하지 못했습니다",
    // account.ts
    checkDeletionFailed: "계정을 삭제하면 어떤 영향이 있는지 확인하지 못했습니다",
    deleteAccountFailed: "계정을 삭제하지 못했습니다",
    // analytics.ts
    loadAnalyticsSettingFailed: "분석 설정을 불러오지 못했습니다",
    changeAnalyticsSettingFailed: "분석 설정을 변경하지 못했습니다",
    loadDocumentAnalyticsFailed: "분석을 불러오지 못했습니다",
    // oauth.ts
    loadSignInRequestFailed: "이 로그인 요청을 불러오지 못했습니다",
    sendAnswerFailed: "응답을 보내지 못했습니다",
    loadConnectedAppsFailed: "연결된 앱을 불러오지 못했습니다",
    disconnectAppFailed: "앱 연결을 해제하지 못했습니다",
    // onboarding-state.ts
    loadOnboardingFailed: "온보딩 정보를 불러오지 못했습니다",
    // onboarding.ts
    saveChoiceFailed: "선택을 저장하지 못했습니다",
    // moderation.ts
    sendReportFailed: "신고를 보내지 못했습니다",
    loadYourReportsFailed: "내 신고 내역을 불러오지 못했습니다",
    loadAdminSummaryFailed: "관리 대기열을 불러오지 못했습니다",
    loadAdminAccountsFailed: "계정을 불러오지 못했습니다",
    exportServerLogFailed: "서버 로그를 다운로드하지 못했습니다",
    exportServerLogBusy: "다운로드를 너무 자주 했습니다. 1분 뒤에 다시 시도하세요.",
    changeAdminAccountFailed: "계정을 변경하지 못했습니다",
    loadBlockedUsersFailed: "차단한 사용자를 불러오지 못했습니다",
    blockFailed: "이 사용자를 차단하지 못했습니다",
    unblockFailed: "이 사용자의 차단을 해제하지 못했습니다",
    loadReportsFailed: "신고 목록을 불러오지 못했습니다",
    resolveReportFailed: "신고를 처리하지 못했습니다",
  },
});
