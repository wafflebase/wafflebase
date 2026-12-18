import { defineMessages } from "@wafflebase/core/i18n";

/** The form builder's Responses tab: link status, Summary and Individual. */
export const formResponsesMessages = defineMessages({
  en: {
    loading: "Loading responses…",
    loadFailed: "Couldn't load responses.",
    retry: "Try again",
    linkedSheet: "Linked sheet",
    openInSheet: "Open in sheet",
    pending: (n: number) => `${n} waiting to be written`,
    noLinkTitle: "No response sheet yet",
    noLinkBody:
      "Link a sheet and each response lands as a row you can sort, filter and chart. To add the responses to a sheet you already have, use Settings.",
    waitingForSheet: (n: number) =>
      n === 1
        ? "1 response waiting to be written to a sheet"
        : `${n} responses waiting to be written to a sheet`,
    linkNewSheet: "Link a new sheet",
    linking: "Linking…",
    linked: (title: string) => (title ? `Responses now go to ${title}` : "Sheet linked"),
    linkFailed: "Couldn't link a sheet. Try again.",
    responses: (n: number) => (n === 1 ? "1 response" : `${n} responses`),
    view: "Response view",
    summary: "Summary",
    individual: "Individual",
    emptyTitle: "No responses yet",
    emptyBody: "Responses appear here once people submit the published form.",
    capped: (shown: number, total: number) =>
      `The summary covers the first ${shown} of ${total} responses. Open the sheet for all of them.`,
    answered: (n: number, total: number) => `${n} of ${total} answered`,
    noAnswers: "No answers yet.",
    latestAnswers: "Latest answers",
    noColumn: "This question has no column in the response sheet.",
    untitledQuestion: "Untitled question",
    optionN: (n: number) => `Option ${n}`,
    barValue: (label: string, count: number, percent: number) =>
      `${label}: ${count} (${percent}%)`,
    previous: "Previous response",
    next: "Next response",
    responseOf: (n: number, total: number) => `Response ${n} of ${total}`,
    submitted: "Submitted",
    noAnswer: "No answer",
    otherColumns: "Other columns",
  },
  ko: {
    loading: "응답을 불러오는 중…",
    loadFailed: "응답을 불러오지 못했습니다.",
    retry: "다시 시도",
    linkedSheet: "연결된 시트",
    openInSheet: "시트에서 열기",
    pending: (n: number) => `${n}개 기록 대기 중`,
    noLinkTitle: "응답 시트가 없습니다",
    noLinkBody:
      "시트를 연결하면 응답이 시트의 행으로 쌓여 정렬, 필터, 차트에 바로 쓸 수 있습니다. 기존 시트에 응답을 추가하려면 설정을 이용하세요.",
    waitingForSheet: (n: number) => `시트에 기록되기를 기다리는 응답 ${n}개`,
    linkNewSheet: "새 시트 연결",
    linking: "연결 중…",
    linked: (title: string) => (title ? `이제 응답이 ${title}에 기록됩니다` : "시트를 연결했습니다"),
    linkFailed: "시트를 연결하지 못했습니다. 다시 시도해 주세요.",
    responses: (n: number) => `응답 ${n}개`,
    view: "응답 보기",
    summary: "요약",
    individual: "개별 보기",
    emptyTitle: "아직 응답이 없습니다",
    emptyBody: "게시된 설문지에 응답이 제출되면 여기에 표시됩니다.",
    capped: (shown: number, total: number) =>
      `요약은 응답 ${total}개 중 처음 ${shown}개를 기준으로 합니다. 전체는 시트에서 확인하세요.`,
    answered: (n: number, total: number) => `${total}개 중 ${n}개 응답`,
    noAnswers: "아직 답변이 없습니다.",
    latestAnswers: "최근 답변",
    noColumn: "응답 시트에 이 질문의 열이 없습니다.",
    untitledQuestion: "제목 없는 질문",
    optionN: (n: number) => `옵션 ${n}`,
    barValue: (label: string, count: number, percent: number) =>
      `${label}: ${count}개 (${percent}%)`,
    previous: "이전 응답",
    next: "다음 응답",
    responseOf: (n: number, total: number) => `응답 ${n} / ${total}`,
    submitted: "제출 시각",
    noAnswer: "응답 없음",
    otherColumns: "기타 열",
  },
});
