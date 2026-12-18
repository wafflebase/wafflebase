import { defineMessages } from "@wafflebase/core/i18n";

/** The public respondent page (`/r/:publicId`) around the form itself. */
export const formRespondMessages = defineMessages({
  en: {
    fallbackTitle: "Form",
    notFoundTitle: "This form isn't available",
    notFoundBody:
      "The link may be mistyped, or the form is no longer published. Ask whoever sent it for a new link.",
    signInTitle: "Sign in to respond",
    signInBody: "This form only accepts responses from members of its workspace.",
    signIn: "Sign in",
    forbiddenTitle: "You can't respond to this form",
    forbiddenBody:
      "It only accepts responses from members of its workspace. If you have another account there, sign in with that one.",
    switchAccount: "Sign in with another account",
    closedDefault: "This form is no longer accepting responses.",
    alreadyTitle: "You've already responded",
    alreadyBody: "This form accepts one response per person.",
    loadFailedTitle: "Couldn't load this form",
    loadFailedBody: "Check your connection and try again.",
    loadUnavailableBody: "The form's server isn't responding. Try again in a minute.",
    retry: "Try again",
    madeWith: "Made with Wafflebase",
    formUpdated: "This form was updated. Please review your answers and submit again.",
    honeypot: "Leave this field empty",
    anonymous: "Anonymous · no sign-in needed",
  },
  ko: {
    fallbackTitle: "설문지",
    notFoundTitle: "열 수 없는 설문지입니다",
    notFoundBody:
      "링크가 잘못되었거나 더 이상 게시되지 않는 설문지입니다. 링크를 보낸 사람에게 새 링크를 요청해 주세요.",
    signInTitle: "로그인 후 응답할 수 있습니다",
    signInBody: "이 설문지는 워크스페이스 멤버의 응답만 받습니다.",
    signIn: "로그인",
    forbiddenTitle: "이 설문지에 응답할 수 없습니다",
    forbiddenBody:
      "이 설문지는 워크스페이스 멤버의 응답만 받습니다. 그 워크스페이스에 속한 다른 계정이 있다면 그 계정으로 로그인해 주세요.",
    switchAccount: "다른 계정으로 로그인",
    closedDefault: "이 설문지는 더 이상 응답을 받지 않습니다.",
    alreadyTitle: "이미 응답했습니다",
    alreadyBody: "이 설문지는 한 사람당 한 번만 응답할 수 있습니다.",
    loadFailedTitle: "설문지를 불러오지 못했습니다",
    loadFailedBody: "연결을 확인한 뒤 다시 시도해 주세요.",
    loadUnavailableBody: "설문지 서버가 응답하지 않습니다. 잠시 후 다시 시도해 주세요.",
    retry: "다시 시도",
    madeWith: "Wafflebase로 만듦",
    formUpdated: "설문지가 수정되었습니다. 답변을 확인한 뒤 다시 제출해 주세요.",
    honeypot: "이 칸은 비워 두세요",
    anonymous: "익명 · 로그인 없이 응답",
  },
});
