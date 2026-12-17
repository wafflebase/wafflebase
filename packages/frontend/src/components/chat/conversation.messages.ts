import { defineMessages } from "@wafflebase/core/i18n";

/** A conversation's log, its composer, a thread, and the `@` list. */
export const conversationMessages = defineMessages({
  en: {
    log: {
      messages: "Messages",
      messagesIn: (channel: string) => `Messages in #${channel}`,
      loading: "Loading messages…",
      noMessages: "No messages yet",
      loadOlder: "Load older messages",
      loadNewer: "Load newer messages",
      newDivider: "New messages",
      newCount: (n: number) =>
        n === 1 ? "1 new message" : `${n} new messages`,
      newBelow: (n: number) =>
        n === 1 ? "1 new message below." : `${n} new messages below.`,
      jumpToLatest: "Jump to latest",
      archivedBanner:
        "This channel is archived. Its history stays readable; nobody can post in it.",
      archivedReason: "This channel is archived. You can read it, but not post.",
      previewing: (channel: string) =>
        `You're previewing #${channel}. Join to send messages.`,
      joinChannel: "Join channel",
      reconnecting:
        "Reconnecting… New messages will appear once the connection is back.",
      sessionEnded:
        "Your session ended, so live updates stopped. Reload to sign in again.",
      reload: "Reload",
      loadOlderFailed: "Couldn't load older messages.",
      loadNewerFailed: "Couldn't load newer messages.",
      sendFailed: "Couldn't send your message.",
      markReadFailed: "Couldn't mark the channel read.",
      joinFailed: "Couldn't join the channel.",
    },
    thread: {
      loading: "Loading replies…",
      loadFailed: "Couldn't load this thread.",
      noReplies: "No replies yet.",
      replies: (n: number) => (n === 1 ? "1 reply" : `${n} replies`),
      showEarlier: "Show earlier replies",
      loadEarlierFailed: "Couldn't load earlier replies.",
      refreshFailed: "Couldn't refresh replies.",
      joinToReply: (channel: string) => `Join #${channel} to reply.`,
      replyPlaceholder: "Reply…",
      sendFailed: "Couldn't send your reply.",
      alsoToConversation: "Also send to the conversation",
      alsoToChannel: (channel: string) => `Also send to #${channel}`,
      alsoToTheChannel: "Also send to the channel",
    },
    composer: {
      placeholder: "Message",
      upload: "Upload a file",
      send: "Send message",
      overLimit: (over: number, limit: string) =>
        `${over} characters over the ${limit} limit`,
      hintFence: (sendKey: string) =>
        `Enter for new line in code · ${sendKey}Enter to send`,
      hint: "Enter to send · Shift+Enter for new line",
      uploadingOne: (name: string) => `Uploading ${name}…`,
      uploadingMany: (n: number) => `Uploading ${n} files…`,
    },
    mentions: {
      label: "Mention suggestions",
      count: (n: number) => (n === 1 ? "1 suggestion" : `${n} suggestions`),
    },
  },
  ko: {
    log: {
      messages: "메시지",
      messagesIn: (channel: string) => `#${channel}의 메시지`,
      loading: "메시지를 불러오는 중…",
      noMessages: "아직 메시지가 없습니다",
      loadOlder: "이전 메시지 불러오기",
      loadNewer: "최근 메시지 불러오기",
      newDivider: "새 메시지",
      newCount: (n: number) => `새 메시지 ${n}개`,
      newBelow: (n: number) => `아래에 새 메시지 ${n}개가 있습니다.`,
      jumpToLatest: "최신 메시지로 이동",
      archivedBanner:
        "보관된 채널입니다. 기록은 계속 읽을 수 있지만 아무도 메시지를 보낼 수 없습니다.",
      archivedReason: "보관된 채널입니다. 읽을 수는 있지만 메시지를 보낼 수 없습니다.",
      previewing: (channel: string) =>
        `#${channel} 미리 보는 중입니다. 메시지를 보내려면 참여하세요.`,
      joinChannel: "채널 참여",
      reconnecting:
        "다시 연결하는 중… 연결이 복구되면 새 메시지가 표시됩니다.",
      sessionEnded:
        "세션이 끝나 실시간 업데이트가 중지되었습니다. 다시 로그인하려면 새로고침하세요.",
      reload: "새로고침",
      loadOlderFailed: "이전 메시지를 불러오지 못했습니다.",
      loadNewerFailed: "최근 메시지를 불러오지 못했습니다.",
      sendFailed: "메시지를 보내지 못했습니다.",
      markReadFailed: "채널을 읽음으로 표시하지 못했습니다.",
      joinFailed: "채널에 참여하지 못했습니다.",
    },
    thread: {
      loading: "답글을 불러오는 중…",
      loadFailed: "스레드를 불러오지 못했습니다.",
      noReplies: "아직 답글이 없습니다.",
      replies: (n: number) => `답글 ${n}개`,
      showEarlier: "이전 답글 보기",
      loadEarlierFailed: "이전 답글을 불러오지 못했습니다.",
      refreshFailed: "답글을 새로 고치지 못했습니다.",
      joinToReply: (channel: string) => `답글을 달려면 #${channel}에 참여하세요.`,
      replyPlaceholder: "답글…",
      sendFailed: "답글을 보내지 못했습니다.",
      alsoToConversation: "대화에도 보내기",
      alsoToChannel: (channel: string) => `#${channel}에도 보내기`,
      alsoToTheChannel: "채널에도 보내기",
    },
    composer: {
      placeholder: "메시지",
      upload: "파일 업로드",
      send: "메시지 보내기",
      overLimit: (over: number, limit: string) =>
        `${limit}자 제한을 ${over}자 초과했습니다`,
      hintFence: (sendKey: string) =>
        `Enter: 코드 줄바꿈 · ${sendKey}Enter: 보내기`,
      hint: "Enter: 보내기 · Shift+Enter: 줄바꿈",
      uploadingOne: (name: string) => `${name} 업로드 중…`,
      uploadingMany: (n: number) => `파일 ${n}개 업로드 중…`,
    },
    mentions: {
      label: "멘션 추천",
      count: (n: number) => `추천 ${n}개`,
    },
  },
});
