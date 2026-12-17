import { defineMessages } from "@wafflebase/core/i18n";

/** The sidebar's get-started checklist and the use-case prompt. */
export const onboardingMessages = defineMessages({
  en: {
    items: {
      createdDocument: "Create a document",
      invitedTeammate: "Invite a teammate",
      sentMessage: "Send a message",
      usedTemplate: "Try a template",
    },
    useCases: {
      team: "Team project",
      class: "Class",
      personal: "Personal notes",
      other: "Other",
    },
    useCaseQuestion: "What will you use Wafflebase for?",
    skip: "Skip",
    answered: 'Thanks. You\'ll find a "Get started" list in the menu.',
    getStarted: "Get started",
    progress: (done: number, total: number) => `${done} of ${total}`,
    progressDone: (done: number, total: number) => `${done} of ${total} done`,
    dismissChecklist: "Dismiss checklist",
    allSet: "You're all set",
    dismiss: "Dismiss",
    itemDone: ", done",
    saveFailed: "Couldn't save your choice",
  },
  ko: {
    items: {
      createdDocument: "문서 만들기",
      invitedTeammate: "팀원 초대하기",
      sentMessage: "메시지 보내기",
      usedTemplate: "템플릿 사용해 보기",
    },
    useCases: {
      team: "팀 프로젝트",
      class: "수업",
      personal: "개인 노트",
      other: "기타",
    },
    useCaseQuestion: "Wafflebase를 어떤 용도로 사용하시나요?",
    skip: "건너뛰기",
    answered: "감사합니다. 메뉴에서 ‘시작하기’ 목록을 확인할 수 있습니다.",
    getStarted: "시작하기",
    progress: (done: number, total: number) => `${done}/${total}`,
    progressDone: (done: number, total: number) =>
      `${total}개 중 ${done}개 완료`,
    dismissChecklist: "체크리스트 닫기",
    allSet: "모든 준비가 끝났습니다",
    dismiss: "닫기",
    itemDone: ", 완료",
    saveFailed: "선택을 저장하지 못했습니다",
  },
});
