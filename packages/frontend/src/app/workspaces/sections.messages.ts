import { defineMessages } from "@wafflebase/core/i18n";

/**
 * The custom emoji and data source sections of workspace settings
 * (`emoji-section.tsx`, `workspace-datasources-section.tsx`).
 */
export const workspaceSectionsMessages = defineMessages({
  en: {
    tryAgain: "Try again",
    cancel: "Cancel",
    delete: "Delete",
    actions: "Actions",
    emoji: {
      title: "Emoji",
      description:
        "Images everyone here can use in chat, as :name: in a message or as a reaction.",
      add: "Add emoji",
      loadFailed: "Couldn't load emoji.",
      emoji: "Emoji",
      addedBy: "Added by",
      added: "Added",
      you: "You",
      deleteLabel: (name: string) => `Delete :${name}:`,
      empty: "No custom emoji yet. Add one, then type :name: in chat.",
      addedToast: (name: string) => `:${name}: added`,
      deletedToast: (name: string) => `:${name}: deleted`,
      deleteFailed: "Couldn't delete the emoji",
      deleteTitle: (name: string) => `Delete :${name}:`,
      deleteDescription: (name: string) =>
        `Reactions with it are removed, and messages that use it show :${name}: as text. This can't be undone.`,
    },
    datasources: {
      title: "Data sources",
      description:
        "Database connections that SQL tabs in this workspace read from. Any member can use them; passwords are never shown again.",
      add: "New data source",
      loadFailed: "Couldn't load data sources.",
      actionsFor: (name: string) => `Actions for ${name}`,
      test: "Test connection",
      edit: "Edit",
      empty: "No data sources yet. Add one to query it from a SQL tab.",
      deleted: "Data source deleted",
      deleteFailed: "Couldn't delete the data source",
      connected: "Connected",
      connectFailed: (error: string) => `Couldn't connect: ${error}`,
      testFailed: "Couldn't test the connection",
      testing: "Testing connection",
      notConnected: "Couldn't connect",
    },
  },
  ko: {
    tryAgain: "다시 시도",
    cancel: "취소",
    delete: "삭제",
    actions: "작업",
    emoji: {
      title: "이모지",
      description:
        "이 워크스페이스의 모든 사람이 채팅에서 쓸 수 있는 이미지입니다. 메시지에 :name: 형식으로 넣거나 반응으로 쓸 수 있습니다.",
      add: "이모지 추가",
      loadFailed: "이모지를 불러오지 못했습니다.",
      emoji: "이모지",
      addedBy: "추가한 사람",
      added: "추가일",
      you: "나",
      deleteLabel: (name: string) => `:${name}: 삭제`,
      empty: "아직 커스텀 이모지가 없습니다. 추가한 다음 채팅에서 :name:을 입력하세요.",
      addedToast: (name: string) => `:${name}:을(를) 추가했습니다`,
      deletedToast: (name: string) => `:${name}:을(를) 삭제했습니다`,
      deleteFailed: "이모지를 삭제하지 못했습니다",
      deleteTitle: (name: string) => `:${name}: 삭제`,
      deleteDescription: (name: string) =>
        `이 이모지로 남긴 반응은 제거되고, 이 이모지를 쓴 메시지에는 :${name}:이(가) 텍스트로 표시됩니다. 이 작업은 되돌릴 수 없습니다.`,
    },
    datasources: {
      title: "데이터 소스",
      description:
        "이 워크스페이스의 SQL 탭이 읽어 오는 데이터베이스 연결입니다. 모든 멤버가 쓸 수 있으며, 비밀번호는 다시 표시되지 않습니다.",
      add: "새 데이터 소스",
      loadFailed: "데이터 소스를 불러오지 못했습니다.",
      actionsFor: (name: string) => `${name} 작업`,
      test: "연결 테스트",
      edit: "편집",
      empty: "아직 데이터 소스가 없습니다. 추가하면 SQL 탭에서 쿼리할 수 있습니다.",
      deleted: "데이터 소스를 삭제했습니다",
      deleteFailed: "데이터 소스를 삭제하지 못했습니다",
      connected: "연결됨",
      connectFailed: (error: string) => `연결하지 못했습니다: ${error}`,
      testFailed: "연결을 테스트하지 못했습니다",
      testing: "연결 테스트 중",
      notConnected: "연결하지 못함",
    },
  },
});
