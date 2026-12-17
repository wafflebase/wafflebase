import { defineMessages } from "@wafflebase/core/i18n";

/** "Copy to my workspace" from the homepage demo. */
export const copyDemoMessages = defineMessages({
  en: {
    copyFailed:
      "Wafflebase couldn't copy the demo. Check your connection and try again.",
    copiedTo: (workspace: string) => `Copied to ${workspace}`,
    noToken: "This link doesn't name a demo to copy.",
    workspacesFailed:
      "Wafflebase couldn't load your workspaces. Check your connection and try again.",
    noWorkspace: "You don't have a workspace to copy the demo into yet.",
    copyThis: "Copy this demo?",
    copyWhere: "Copy to which workspace?",
    copyTo: (workspace: string) => `Copy to ${workspace}`,
    body: "You get your own editable copy of the demo as it is right now. Anyone can edit the demo, so check it over before you share it.",
    errorTitle: "Couldn't copy the demo",
    goHome: "Go to Wafflebase",
  },
  ko: {
    copyFailed:
      "데모를 복사하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
    copiedTo: (workspace: string) => `${workspace}에 복사했습니다`,
    noToken: "이 링크에는 복사할 데모가 지정되어 있지 않습니다.",
    workspacesFailed:
      "워크스페이스를 불러오지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
    noWorkspace: "아직 데모를 복사할 워크스페이스가 없습니다.",
    copyThis: "이 데모를 복사하시겠습니까?",
    copyWhere: "어느 워크스페이스에 복사할까요?",
    copyTo: (workspace: string) => `${workspace}에 복사`,
    body: "현재 상태 그대로 편집 가능한 데모 사본을 받게 됩니다. 데모는 누구나 편집할 수 있으므로 공유하기 전에 내용을 확인하세요.",
    errorTitle: "데모를 복사하지 못했습니다",
    goHome: "Wafflebase로 이동",
  },
});
