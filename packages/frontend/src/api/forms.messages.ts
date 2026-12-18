import { defineMessages } from "@wafflebase/core/i18n";

/**
 * What a failed form request tells the user. These become `HttpError`
 * messages (the `assertOk` fallbacks), so they reach toasts through
 * `userFacingError`. Called when the request fails, never at module scope.
 */
export const formsApiMessages = defineMessages({
  en: {
    loadStatusFailed: "Couldn't load the form's publishing status",
    publishFailed: "Couldn't publish the form",
    linkFailed: "Couldn't link a response sheet",
    setLiveSettingsFailed: "Couldn't update the live form",
    loadResponsesFailed: "Couldn't load responses",
    loadPublishedFailed: "Couldn't load the published form",
  },
  ko: {
    loadStatusFailed: "설문지 게시 상태를 불러오지 못했습니다",
    publishFailed: "설문지를 게시하지 못했습니다",
    linkFailed: "응답 시트를 연결하지 못했습니다",
    setLiveSettingsFailed: "게시된 설문지를 업데이트하지 못했습니다",
    loadResponsesFailed: "응답을 불러오지 못했습니다",
    loadPublishedFailed: "게시된 설문지를 불러오지 못했습니다",
  },
});
