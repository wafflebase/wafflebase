import { defineMessages } from "@wafflebase/core/i18n";

/**
 * The Chat page's dialogs: new channel and browse, new message, add people,
 * members, channel settings, leave, mark all read, and the member picker
 * they share.
 */
export const chatDialogMessages = defineMessages({
  en: {
    common: {
      cancel: "Cancel",
      add: "Add",
      tryAgain: "Try again",
      bot: "Bot",
      loadingPeople: "Loading people…",
      name: "Name",
      topic: "Topic",
      topicPlaceholder: "What is this channel about?",
      joinFailed: "Couldn't join the channel.",
    },
    newDm: {
      title: "New message",
      description: (max: number) => `Pick up to ${max} people from this workspace.`,
      start: "Start conversation",
      failed: "Couldn't start the conversation. Try again.",
    },
    addPeople: {
      title: (channel: string) => `Add people to #${channel}`,
      description: "They'll see the channel and its history.",
      added: (n: number, channel: string) =>
        n === 1
          ? `Added 1 person to #${channel}`
          : `Added ${n} people to #${channel}`,
      failed: "Couldn't add people to the channel. Try again.",
    },
    picker: {
      loadFailed: "Couldn't load the people in this workspace.",
      alone: "You're the only one in this workspace so far.",
      /** The link's text is passed to `link`, which renders it. */
      inviteFromSettings: <T>(link: (text: string) => T) => [
        link("Invite people"),
        " from workspace settings.",
      ],
      askOwner: "Ask a workspace owner to invite people.",
      selected: "Selected people",
      remove: (name: string) => `Remove ${name}`,
      search: "Search people",
      members: "Workspace members",
      noMatch: (query: string) => `No one matches “${query}”.`,
      alreadyHere: "Already here",
      max: (n: number) =>
        `A conversation can include up to ${n} people, you included.`,
    },
    members: {
      count: (n: number) => (n === 1 ? "1 member" : `${n} members`),
      sentence: (people: number, bots: number) => {
        const parts = [
          people === 1 ? "1 person" : `${people} people`,
          ...(bots === 0 ? [] : [bots === 1 ? "1 bot" : `${bots} bots`]),
        ];
        return `${parts.join(" and ")} ${people + bots === 1 ? "is" : "are"} in this channel.`;
      },
      title: (channel: string) => `Members of #${channel}`,
      everyone: "Everyone in this channel.",
      addPeople: "Add people",
      loadFailed: "Couldn't load the members of this channel.",
      list: "Channel members",
      confirmRemove: (name: string, channel: string) =>
        `Remove ${name} from #${channel}?`,
      remove: "Remove",
      removeName: (name: string) => `Remove ${name}`,
      you: " (you)",
      removed: (name: string, channel: string) =>
        `Removed ${name} from #${channel}`,
      removeFailed: "Couldn't remove them from the channel.",
    },
    newChannel: {
      createTitle: "Create a channel",
      browseTitle: "Browse channels",
      createDescription: "A channel holds the conversation about one topic.",
      browseDescription:
        "Public channels you haven't joined. Preview one before joining.",
      createTab: "Create",
      browseTab: (n: number) => (n > 0 ? `Browse (${n})` : "Browse"),
      namePlaceholder: "e.g. q4-planning",
      optional: "(optional)",
      makePrivate: "Make private",
      privateHint:
        "Only people you add can read it. Its name is still reserved across the workspace.",
      create: "Create channel",
      createFailed: "Couldn't create the channel. Try again.",
      inEvery: "You're in every public channel here.",
      preview: "Preview",
      join: "Join",
      showArchived: (n: number) => `Show archived channels (${n})`,
      archived: "Archived",
      open: "Open",
    },
    settings: {
      renameTitle: "Rename channel",
      renameDescription: (channel: string) =>
        `Links to #${channel} keep working under the new name.`,
      rename: "Rename",
      renameFailed: "Couldn't rename the channel. Try again.",
      topicTitle: "Edit topic",
      topicDescription:
        "Shown beside the channel name. Leave it empty to remove it.",
      saveTopic: "Save topic",
      topicFailed: "Couldn't save the topic. Try again.",
      archiveTitle: (channel: string) => `Archive #${channel}?`,
      archiveDescription:
        "Nobody will be able to post in it. It moves to Archived in the channel list, where everyone who can see it now can still read its history, and it can be unarchived later.",
      archive: "Archive channel",
      archiveFailed: "Couldn't archive the channel. Try again.",
      archived: (channel: string) => `Archived #${channel}`,
    },
    leave: {
      title: (channel: string) => `Leave #${channel}?`,
      description: (channel: string) =>
        `You'll need an invite from a member to rejoin #${channel}.`,
      leave: "Leave channel",
    },
    markAllRead: {
      title: "Mark everything as read?",
      description: (n: number) =>
        n === 1
          ? "1 conversation has unread messages."
          : `${n} conversations have unread messages.`,
      confirm: "Mark as read",
      failed: "Couldn't mark everything read.",
    },
  },
  ko: {
    common: {
      cancel: "취소",
      add: "추가",
      tryAgain: "다시 시도",
      bot: "봇",
      loadingPeople: "사람을 불러오는 중…",
      name: "이름",
      topic: "주제",
      topicPlaceholder: "이 채널은 어떤 주제를 다루나요?",
      joinFailed: "채널에 참여하지 못했습니다.",
    },
    newDm: {
      title: "새 메시지",
      description: (max: number) =>
        `이 워크스페이스에서 최대 ${max}명을 선택하세요.`,
      start: "대화 시작",
      failed: "대화를 시작하지 못했습니다. 다시 시도하세요.",
    },
    addPeople: {
      title: (channel: string) => `#${channel}에 사람 추가`,
      description: "추가된 사람은 채널과 그 기록을 볼 수 있습니다.",
      added: (n: number, channel: string) => `#${channel}에 ${n}명을 추가했습니다`,
      failed: "채널에 사람을 추가하지 못했습니다. 다시 시도하세요.",
    },
    picker: {
      loadFailed: "이 워크스페이스의 사람을 불러오지 못했습니다.",
      alone: "아직 이 워크스페이스에는 나만 있습니다.",
      inviteFromSettings: <T>(link: (text: string) => T) => [
        "워크스페이스 설정에서 ",
        link("사람을 초대"),
        "하세요.",
      ],
      askOwner: "워크스페이스 소유자에게 초대를 요청하세요.",
      selected: "선택한 사람",
      remove: (name: string) => `${name} 님 제거`,
      search: "사람 검색",
      members: "워크스페이스 멤버",
      noMatch: (query: string) => `“${query}”와(과) 일치하는 사람이 없습니다.`,
      alreadyHere: "이미 참여 중",
      max: (n: number) => `대화에는 나를 포함해 최대 ${n}명이 참여할 수 있습니다.`,
    },
    members: {
      count: (n: number) => `멤버 ${n}명`,
      sentence: (people: number, bots: number) =>
        bots === 0
          ? `이 채널에 ${people}명이 있습니다.`
          : `이 채널에 사람 ${people}명과 봇 ${bots}개가 있습니다.`,
      title: (channel: string) => `#${channel} 멤버`,
      everyone: "이 채널의 모든 사람입니다.",
      addPeople: "사람 추가",
      loadFailed: "이 채널의 멤버를 불러오지 못했습니다.",
      list: "채널 멤버",
      confirmRemove: (name: string, channel: string) =>
        `#${channel}에서 ${name} 님을 제거하시겠습니까?`,
      remove: "제거",
      removeName: (name: string) => `${name} 님 제거`,
      you: " (나)",
      removed: (name: string, channel: string) =>
        `#${channel}에서 ${name} 님을 제거했습니다`,
      removeFailed: "채널에서 제거하지 못했습니다.",
    },
    newChannel: {
      createTitle: "채널 만들기",
      browseTitle: "채널 둘러보기",
      createDescription: "채널은 하나의 주제에 관한 대화를 모아 둡니다.",
      browseDescription:
        "참여하지 않은 공개 채널입니다. 참여하기 전에 미리 볼 수 있습니다.",
      createTab: "만들기",
      browseTab: (n: number) => (n > 0 ? `둘러보기 (${n})` : "둘러보기"),
      namePlaceholder: "예: q4-planning",
      optional: "(선택 사항)",
      makePrivate: "비공개로 만들기",
      privateHint:
        "추가한 사람만 읽을 수 있습니다. 채널 이름은 워크스페이스 전체에서 계속 사용 중으로 남습니다.",
      create: "채널 만들기",
      createFailed: "채널을 만들지 못했습니다. 다시 시도하세요.",
      inEvery: "이 워크스페이스의 모든 공개 채널에 참여하고 있습니다.",
      preview: "미리 보기",
      join: "참여",
      showArchived: (n: number) => `보관된 채널 보기 (${n})`,
      archived: "보관됨",
      open: "열기",
    },
    settings: {
      renameTitle: "채널 이름 바꾸기",
      renameDescription: (channel: string) =>
        `#${channel}(으)로 연결된 링크는 새 이름으로도 계속 작동합니다.`,
      rename: "이름 바꾸기",
      renameFailed: "채널 이름을 바꾸지 못했습니다. 다시 시도하세요.",
      topicTitle: "주제 수정",
      topicDescription:
        "채널 이름 옆에 표시됩니다. 비워 두면 주제가 삭제됩니다.",
      saveTopic: "주제 저장",
      topicFailed: "주제를 저장하지 못했습니다. 다시 시도하세요.",
      archiveTitle: (channel: string) => `#${channel}을(를) 보관하시겠습니까?`,
      archiveDescription:
        "아무도 이 채널에 메시지를 보낼 수 없게 됩니다. 채널 목록의 보관됨으로 이동하며, 지금 볼 수 있는 사람은 계속 기록을 읽을 수 있습니다. 나중에 보관을 해제할 수 있습니다.",
      archive: "채널 보관",
      archiveFailed: "채널을 보관하지 못했습니다. 다시 시도하세요.",
      archived: (channel: string) => `#${channel}을(를) 보관했습니다`,
    },
    leave: {
      title: (channel: string) => `#${channel}에서 나가시겠습니까?`,
      description: (channel: string) =>
        `#${channel}에 다시 참여하려면 멤버의 초대가 필요합니다.`,
      leave: "채널 나가기",
    },
    markAllRead: {
      title: "모두 읽음으로 표시하시겠습니까?",
      description: (n: number) => `대화 ${n}개에 읽지 않은 메시지가 있습니다.`,
      confirm: "읽음으로 표시",
      failed: "모두 읽음으로 표시하지 못했습니다.",
    },
  },
});
