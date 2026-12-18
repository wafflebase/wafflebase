import { defineMessages } from "@wafflebase/core/i18n";

/** The form builder's shortcut sheet (?): headings and descriptions. */
export const formShortcutsMessages = defineMessages({
  en: {
    title: "Keyboard shortcuts",
    menuItem: "Keyboard shortcuts",
    categories: {
      outline: "Outline",
      question: "Question title",
      editing: "Editing",
      help: "Help",
    },
    descriptions: {
      select: "Select the previous or next item",
      move: "Move the selected item up or down",
      addAfter: "Add a question after the selected one",
      delete: "Delete the selected item",
      chooseType: "Type / in an empty title to choose the question type",
      addNext: "Add the next question",
      duplicate: "Duplicate the selected item",
      undo: "Undo",
      redo: "Redo",
      help: "Show keyboard shortcuts",
    },
  },
  ko: {
    title: "단축키",
    menuItem: "단축키",
    categories: {
      outline: "개요",
      question: "질문 제목",
      editing: "편집",
      help: "도움말",
    },
    descriptions: {
      select: "이전 또는 다음 항목 선택",
      move: "선택한 항목을 위나 아래로 이동",
      addAfter: "선택한 질문 뒤에 질문 추가",
      delete: "선택한 항목 삭제",
      chooseType: "빈 제목에 /를 입력해 질문 유형 선택",
      addNext: "다음 질문 추가",
      duplicate: "선택한 항목 복제",
      undo: "실행 취소",
      redo: "다시 실행",
      help: "단축키 보기",
    },
  },
});
