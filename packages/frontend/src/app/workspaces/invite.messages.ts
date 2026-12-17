import { defineMessages } from "@wafflebase/core/i18n";

/** The invite link page (`invite-accept.tsx`). */
export const inviteMessages = defineMessages({
  en: {
    /** `reason` is the server's refusal, already ending in a period. */
    askForNewLink: (reason: string) =>
      `${reason} Ask whoever invited you for a new link.`,
    unreachable:
      "Wafflebase couldn't be reached to accept it. Check your connection and open the link again.",
    unusable: "This invite can't be used",
    goHome: "Go to Wafflebase",
    title: "Join this workspace?",
    join: "Join workspace",
    notNow: "Not now",
    body: "This link invites you to a workspace. Its members will see your name and email once you join.",
  },
  ko: {
    askForNewLink: (reason: string) =>
      `${reason} 초대한 분에게 새 링크를 요청하세요.`,
    unreachable:
      "Wafflebase에 연결하지 못해 초대를 수락할 수 없습니다. 연결을 확인하고 링크를 다시 여세요.",
    unusable: "이 초대는 사용할 수 없습니다",
    goHome: "Wafflebase로 이동",
    title: "이 워크스페이스에 참여하시겠습니까?",
    join: "워크스페이스 참여",
    notNow: "나중에",
    body: "이 링크는 워크스페이스 초대 링크입니다. 참여하면 멤버들에게 내 이름과 이메일이 표시됩니다.",
  },
});
