import { defineMessages } from "@wafflebase/core/i18n";

/**
 * The form a respondent fills in: the builder preview and the public
 * respondent page render the same strings.
 */
export const formRendererMessages = defineMessages({
  en: {
    untitledForm: "Untitled form",
    untitledQuestion: "Untitled question",
    optionN: (n: number) => `Option ${n}`,
    emptyForm: "This form has no questions yet.",
    /** After a red asterisk the renderer draws itself. */
    requiredNote: "Indicates a required question",
    requiredMark: "(required)",
    yourAnswer: "Your answer",
    choose: "Choose",
    clearSelection: "Clear selection",
    ratingStar: (n: number, max: number) =>
      n === 1 ? `1 star of ${max}` : `${n} stars of ${max}`,
    back: "Back",
    next: "Next",
    submit: "Submit",
    submitting: "Submitting…",
    progress: "Form progress",
    page: (n: number) => `Page ${n}`,
    progressText: (n: number, percent: number) => `Page ${n}, ${percent}% done`,
    checkErrors: "Some answers need attention. Check the highlighted questions.",
    submitFailed:
      "Couldn't send your response. Check your connection and submit again; your answers are still here.",
    submitUnavailable:
      "The form's server isn't responding. Try again in a minute; your answers are still here.",
    responseSent: "Response sent",
    confirmationDefault: "Your response has been recorded.",
    previewConfirmation:
      "This is a preview, so the answers weren't recorded.",
    submitAnother: "Submit another response",
    closePage: "You can close this page.",
    answersGoTo: (workspace: string) => `Your answers go to ${workspace}.`,
    dateTime: {
      previousMonth: "Previous month",
      nextMonth: "Next month",
      /** `date` is the full date, already in the respondent's language. */
      day: (date: string, today: boolean, unavailable: boolean) =>
        `${date}${today ? ", today" : ""}${unavailable ? ", unavailable" : ""}`,
      morning: "Morning",
      afternoon: "Afternoon",
      times: "Available times",
      pickDateFirst: "Pick a date to see times",
      timeZone: (zone: string) => `Times in ${zone}`,
      /** Under a capacity slot's time: seats still open. */
      seatsLeft: (n: number) => `${n} left`,
      /** Under a full slot that still queues answers. */
      waitlist: (n: number) => (n === 0 ? "Join waitlist" : `Waitlist · ${n}`),
      full: "Full",
      /** A slot button's accessible name: its time, then its availability. */
      slot: (time: string, availability: string) => `${time}, ${availability}`,
    },
    booking: {
      confirmed: "Your booking is confirmed.",
      waitlisted: (position: number) =>
        `You're #${position} on the waitlist. The organizer will contact you if a seat opens.`,
      /** With more than one booking, each line names its question first. */
      forQuestion: (question: string, line: string) => `${question}: ${line}`,
    },
    errors: {
      required: "This question is required.",
      invalidOption: "Choose one of the listed options.",
      invalidValue: "Enter a valid answer.",
      tooLong: (max: number) => `Use at most ${max} characters.`,
      number: "Enter a number.",
      numberBetween: (min: number, max: number) =>
        `Enter a number between ${min} and ${max}.`,
      numberAtLeast: (min: number) => `Enter a number of at least ${min}.`,
      numberAtMost: (max: number) => `Enter a number of at most ${max}.`,
      lengthBetween: (min: number, max: number) =>
        `Use between ${min} and ${max} characters.`,
      lengthAtLeast: (min: number) => `Use at least ${min} characters.`,
      lengthAtMost: (max: number) => `Use at most ${max} characters.`,
      email: "Enter an email address, like name@example.com.",
      url: "Enter a full web address starting with http:// or https://.",
      pattern: "This answer isn't in the expected format.",
      outOfRange: "That date or time can't be chosen. Pick another time.",
      slotFull: "That time just filled up. Pick another time.",
    },
  },
  ko: {
    untitledForm: "제목 없는 설문지",
    untitledQuestion: "제목 없는 질문",
    optionN: (n: number) => `옵션 ${n}`,
    emptyForm: "아직 질문이 없습니다.",
    requiredNote: "필수 질문",
    requiredMark: "(필수)",
    yourAnswer: "내 답변",
    choose: "선택",
    clearSelection: "선택 해제",
    ratingStar: (n: number, max: number) => `별 ${max}개 중 ${n}개`,
    back: "이전",
    next: "다음",
    submit: "제출",
    submitting: "제출 중…",
    progress: "진행률",
    page: (n: number) => `${n}페이지`,
    progressText: (n: number, percent: number) => `${n}페이지, ${percent}% 완료`,
    checkErrors: "확인이 필요한 답변이 있습니다. 표시된 질문을 확인해 주세요.",
    submitFailed:
      "응답을 보내지 못했습니다. 연결을 확인한 뒤 다시 제출해 주세요. 입력한 답변은 그대로 남아 있습니다.",
    submitUnavailable:
      "설문지 서버가 응답하지 않습니다. 잠시 후 다시 시도해 주세요. 입력한 답변은 그대로 남아 있습니다.",
    responseSent: "응답을 보냈습니다",
    confirmationDefault: "응답이 기록되었습니다.",
    previewConfirmation: "미리보기이므로 답변이 기록되지 않았습니다.",
    submitAnother: "다른 응답 제출",
    closePage: "이 페이지를 닫아도 됩니다.",
    answersGoTo: (workspace: string) => `답변은 ${workspace}에 저장됩니다.`,
    dateTime: {
      previousMonth: "이전 달",
      nextMonth: "다음 달",
      day: (date: string, today: boolean, unavailable: boolean) =>
        `${date}${today ? ", 오늘" : ""}${unavailable ? ", 선택 불가" : ""}`,
      morning: "오전",
      afternoon: "오후",
      times: "선택 가능한 시간",
      pickDateFirst: "날짜를 고르면 시간이 나타납니다",
      timeZone: (zone: string) => `${zone} 기준`,
      seatsLeft: (n: number) => `${n}자리 남음`,
      waitlist: (n: number) => (n === 0 ? "대기 신청" : `대기 ${n}명`),
      full: "마감",
      slot: (time: string, availability: string) => `${time}, ${availability}`,
    },
    booking: {
      confirmed: "예약이 확정됐습니다.",
      waitlisted: (position: number) =>
        `대기 ${position}번으로 신청했습니다. 자리가 나면 주최자가 연락합니다.`,
      forQuestion: (question: string, line: string) => `${question}: ${line}`,
    },
    errors: {
      required: "필수 질문입니다.",
      invalidOption: "목록에 있는 항목을 선택해 주세요.",
      invalidValue: "올바른 값을 입력해 주세요.",
      tooLong: (max: number) => `${max}자 이내로 입력해 주세요.`,
      number: "숫자를 입력해 주세요.",
      numberBetween: (min: number, max: number) =>
        `${min}에서 ${max} 사이의 숫자를 입력해 주세요.`,
      numberAtLeast: (min: number) => `${min} 이상의 숫자를 입력해 주세요.`,
      numberAtMost: (max: number) => `${max} 이하의 숫자를 입력해 주세요.`,
      lengthBetween: (min: number, max: number) =>
        `${min}자 이상 ${max}자 이하로 입력해 주세요.`,
      lengthAtLeast: (min: number) => `${min}자 이상 입력해 주세요.`,
      lengthAtMost: (max: number) => `${max}자 이하로 입력해 주세요.`,
      email: "이메일 주소를 입력해 주세요. 예: name@example.com",
      url: "http:// 또는 https://로 시작하는 전체 주소를 입력해 주세요.",
      pattern: "요청한 형식과 맞지 않습니다.",
      outOfRange: "선택할 수 없는 날짜나 시간입니다. 다른 시간을 골라 주세요.",
      slotFull: "방금 마감됐습니다. 다른 시간을 골라 주세요.",
    },
  },
});
