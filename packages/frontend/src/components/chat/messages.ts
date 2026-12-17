import { defineMessages } from "@wafflebase/core/i18n";

/**
 * Chat's shared strings: times and days, jumping by date, presence, typing,
 * broadcasts, reactions' summaries, and the editor's chat panel. The log,
 * composer and thread are in `conversation.messages.ts`; a message's own
 * row in `message.messages.ts`; emoji in `emoji.messages.ts`.
 */
export const chatMessages = defineMessages({
  en: {
    common: {
      retry: "Retry",
      cancel: "Cancel",
      save: "Save",
      delete: "Delete",
      loading: "Loading…",
      bot: "Bot",
      deletedUser: "Deleted user",
    },
    time: {
      today: "Today",
      yesterday: "Yesterday",
      todayAt: (time: string) => `today at ${time}`,
      yesterdayAt: (time: string) => `yesterday at ${time}`,
      daysAgo: (n: number) => `${n} days ago`,
      onDay: (day: string) => `on ${day}`,
    },
    jump: {
      presets: {
        today: "Today",
        yesterday: "Yesterday",
        week: "Last week",
        month: "Last month",
        beginning: "The beginning",
      },
      pickDate: "Pick a date…",
      menuLabel: (day: string) => `Jump to date, from ${day}`,
      title: "Jump to date",
      description:
        "Opens at the first message of that day, or the next day with messages.",
      date: "Date",
      go: "Go",
      noMessagesYet: "No messages yet.",
      noneSince: (day: string) =>
        `No messages since ${day}. Showing the latest.`,
      beginning: (day: string) =>
        `Showing the beginning of the channel, ${day}.`,
      noneOn: (asked: string, landed: string) =>
        `No messages on ${asked}. Showing ${landed}.`,
      showingDay: (day: string) => `Showing messages from ${day}.`,
      deletedUser: "a deleted user",
      linkLanded: (who: string, day: string, time: string) =>
        `Showing a message from ${who}, ${day} at ${time}.`,
      linkDetached: (where: string) =>
        `${where} Newer messages are not loaded; Jump to latest returns to the present.`,
    },
    presence: {
      active: "Active",
      away: "Away",
      /** Appended to a name for screen readers: "Minji, active". */
      activeSuffix: ", active",
      awaySuffix: ", away",
      setActive: "Set yourself active",
      setAway: "Set yourself away",
      visibility: "People in your workspaces can see this.",
      statusFailed: "Couldn't change your status.",
      showDocument: "Show which document I'm in",
      showDocumentHint: "Teammates who can open it see its title.",
      settingFailed: "Couldn't change your setting.",
    },
    typing: {
      one: (name: string) => `${name} is typing…`,
      two: (a: string, b: string) => `${a} and ${b} are typing…`,
      several: "Several people are typing…",
      startedOne: (name: string) => `${name} is typing`,
      startedTwo: (a: string, b: string) => `${a} and ${b} are typing`,
      startedSeveral: "Several people are typing",
    },
    broadcast: {
      everyoneInWorkspace: "Notify everyone in the workspace",
      everyoneInChannel: "Notify everyone in this channel",
      activeMembers: "Notify active members",
      title: (count: number, channel: string) =>
        count === 1
          ? `Notify 1 person in #${channel}?`
          : `Notify ${count} people in #${channel}?`,
      channelDescription:
        "@channel notifies everyone in this channel, including people who are away.",
      hereDescription: (count: number) =>
        count === 1
          ? "@here notifies the 1 person active now."
          : `@here notifies the ${count} people active now.`,
      action: (count: number) =>
        count === 1 ? "Notify 1 person" : `Notify ${count} people`,
    },
    reactions: {
      you: "You",
      others: (n: number) => (n === 1 ? "1 other" : `${n} others`),
      list: (names: string[]) =>
        names.length <= 1
          ? (names[0] ?? "")
          : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`,
      tooltip: (who: string, emoji: string) => `${who} reacted with ${emoji}`,
      label: (emoji: string, count: number, me: boolean) =>
        `${emoji}, ${count === 1 ? "1 reaction" : `${count} reactions`}${me ? ", including you" : ""}`,
      addFailed: "Couldn't add the reaction. Try again.",
      removeFailed: "Couldn't remove the reaction. Try again.",
    },
    unread: {
      mentions: (n: number) =>
        n === 1 ? "1 unread mention" : `${n} unread mentions`,
      messages: (n: number) =>
        n === 1 ? "1 unread message" : `${n} unread messages`,
      some: "unread messages",
    },
    discussion: {
      fromPerson: (name: string) => `New messages from ${name}`,
      inChannel: (name: string) => `New messages in ${name}`,
    },
    notices: {
      replyTooFar: "That reply is too far back in this thread to open directly.",
      messageNotFound:
        "That message couldn't be found. It may have been deleted, or the link is incomplete.",
      loadMessagesFailed: "Couldn't load messages.",
      markUnreadFailed: "Couldn't mark the message unread.",
      serverRefused: "The server refused this message.",
    },
    share: {
      pastedImage: "Pasted image",
      untitledFile: "Untitled File",
      uploadFailed: (name: string) =>
        `Couldn't upload ${name}. Check your connection and retry.`,
      theFile: "the file",
      slide: (n: number) => `Slide ${n}`,
    },
    panel: {
      chat: "Chat",
      /** The header toggle's panel name, lower case ("Show chat"). */
      toggle: "chat",
      chatWith: (label: string) => `Chat: ${label}`,
      backToConversation: "Back to conversation",
      thread: "Thread",
      switchChannel: "Switch channel",
      channelSwitch: (label: string) => `Channel: ${label}. Switch channel`,
      currentChannel: "Current channel",
      openInChat: "Open in Chat",
      close: "Close chat panel",
      loadChannelsFailed: "Couldn't load your channels.",
      noChannels: "You're not in any channels yet.",
      goToChat: "Go to Chat",
      messageDm: (label: string) => `Message ${label}`,
      messageChannel: (label: string) => `Message #${label}`,
    },
  },
  ko: {
    common: {
      retry: "다시 시도",
      cancel: "취소",
      save: "저장",
      delete: "삭제",
      loading: "불러오는 중…",
      bot: "봇",
      deletedUser: "삭제된 사용자",
    },
    time: {
      today: "오늘",
      yesterday: "어제",
      todayAt: (time: string) => `오늘 ${time}`,
      yesterdayAt: (time: string) => `어제 ${time}`,
      daysAgo: (n: number) => `${n}일 전`,
      onDay: (day: string) => day,
    },
    jump: {
      presets: {
        today: "오늘",
        yesterday: "어제",
        week: "지난주",
        month: "지난달",
        beginning: "처음",
      },
      pickDate: "날짜 선택…",
      menuLabel: (day: string) => `날짜로 이동, 현재 ${day}`,
      title: "날짜로 이동",
      description:
        "그날의 첫 메시지로 이동합니다. 메시지가 없으면 메시지가 있는 다음 날로 이동합니다.",
      date: "날짜",
      go: "이동",
      noMessagesYet: "아직 메시지가 없습니다.",
      noneSince: (day: string) =>
        `${day} 이후 메시지가 없습니다. 최신 메시지를 표시합니다.`,
      beginning: (day: string) => `채널의 처음인 ${day}부터 표시합니다.`,
      noneOn: (asked: string, landed: string) =>
        `${asked}에는 메시지가 없습니다. ${landed}의 메시지를 표시합니다.`,
      showingDay: (day: string) => `${day}의 메시지를 표시합니다.`,
      deletedUser: "삭제된 사용자",
      linkLanded: (who: string, day: string, time: string) =>
        `${who} 님이 ${day} ${time}에 보낸 메시지를 표시합니다.`,
      linkDetached: (where: string) =>
        `${where} 최근 메시지는 불러오지 않았습니다. 최신 메시지로 이동하면 현재로 돌아갑니다.`,
    },
    presence: {
      active: "활동 중",
      away: "자리 비움",
      activeSuffix: ", 활동 중",
      awaySuffix: ", 자리 비움",
      setActive: "활동 중으로 표시",
      setAway: "자리 비움으로 표시",
      visibility: "워크스페이스 멤버에게 표시됩니다.",
      statusFailed: "상태를 바꾸지 못했습니다.",
      showDocument: "내가 보고 있는 문서 표시",
      showDocumentHint: "문서를 열 수 있는 팀원에게 제목이 표시됩니다.",
      settingFailed: "설정을 바꾸지 못했습니다.",
    },
    typing: {
      one: (name: string) => `${name} 님이 입력 중…`,
      two: (a: string, b: string) => `${a} 님과 ${b} 님이 입력 중…`,
      several: "여러 명이 입력 중…",
      startedOne: (name: string) => `${name} 님이 입력 중`,
      startedTwo: (a: string, b: string) => `${a} 님과 ${b} 님이 입력 중`,
      startedSeveral: "여러 명이 입력 중",
    },
    broadcast: {
      everyoneInWorkspace: "워크스페이스의 모든 사람에게 알림",
      everyoneInChannel: "이 채널의 모든 사람에게 알림",
      activeMembers: "활동 중인 멤버에게 알림",
      title: (count: number, channel: string) =>
        `#${channel}의 ${count}명에게 알림을 보내시겠습니까?`,
      channelDescription:
        "@channel은 자리 비움 상태인 사람을 포함해 이 채널의 모든 사람에게 알립니다.",
      hereDescription: (count: number) =>
        `@here는 지금 활동 중인 ${count}명에게 알립니다.`,
      action: (count: number) => `${count}명에게 알림`,
    },
    reactions: {
      you: "나",
      others: (n: number) => `외 ${n}명`,
      list: (names: string[]) => names.join(", "),
      tooltip: (who: string, emoji: string) => `${who} 님이 ${emoji}(으)로 반응함`,
      label: (emoji: string, count: number, me: boolean) =>
        `${emoji}, 반응 ${count}개${me ? ", 나 포함" : ""}`,
      addFailed: "반응을 추가하지 못했습니다. 다시 시도하세요.",
      removeFailed: "반응을 삭제하지 못했습니다. 다시 시도하세요.",
    },
    unread: {
      mentions: (n: number) => `읽지 않은 멘션 ${n}개`,
      messages: (n: number) => `읽지 않은 메시지 ${n}개`,
      some: "읽지 않은 메시지",
    },
    discussion: {
      fromPerson: (name: string) => `${name} 님의 새 메시지`,
      inChannel: (name: string) => `${name}의 새 메시지`,
    },
    notices: {
      replyTooFar: "이 답글은 스레드에서 너무 오래전 것이라 바로 열 수 없습니다.",
      messageNotFound:
        "메시지를 찾을 수 없습니다. 삭제되었거나 링크가 불완전할 수 있습니다.",
      loadMessagesFailed: "메시지를 불러오지 못했습니다.",
      markUnreadFailed: "메시지를 읽지 않음으로 표시하지 못했습니다.",
      serverRefused: "서버가 이 메시지를 거부했습니다.",
    },
    share: {
      pastedImage: "붙여넣은 이미지",
      untitledFile: "제목 없는 파일",
      uploadFailed: (name: string) =>
        `${name}을(를) 업로드하지 못했습니다. 연결을 확인하고 다시 시도하세요.`,
      theFile: "파일",
      slide: (n: number) => `슬라이드 ${n}`,
    },
    panel: {
      chat: "채팅",
      toggle: "채팅",
      chatWith: (label: string) => `채팅: ${label}`,
      backToConversation: "대화로 돌아가기",
      thread: "스레드",
      switchChannel: "채널 전환",
      channelSwitch: (label: string) => `채널: ${label}. 채널 전환`,
      currentChannel: "현재 채널",
      openInChat: "채팅에서 열기",
      close: "채팅 패널 닫기",
      loadChannelsFailed: "채널을 불러오지 못했습니다.",
      noChannels: "아직 참여한 채널이 없습니다.",
      goToChat: "채팅으로 이동",
      messageDm: (label: string) => `${label} 님에게 메시지 보내기`,
      messageChannel: (label: string) => `#${label}에 메시지 보내기`,
    },
  },
});
