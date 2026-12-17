import type { ReactNode } from "react";
import { defineMessages } from "@wafflebase/core/i18n";

/**
 * Bot members: their status words (`bot-status.ts`, also read by chat), the
 * settings section and the Connect dialog.
 */
export const botsMessages = defineMessages({
  en: {
    status: {
      notConnected: "Not connected",
      listening: "Listening",
      offline: "Offline",
      offlineSince: (ago: string) => `Offline · last seen ${ago}`,
      pairedNotListening: "Paired, not listening yet",
      ownerOnly: "Owner only",
    },
    reach: {
      onlyOwner: (owner: string, bot: string) =>
        `Only ${owner} can give ${bot} work, so it won't answer you.`,
      noOwner: (bot: string) => `${bot} has no owner, so it won't answer.`,
      notConnected: (bot: string) =>
        `${bot} isn't connected. Connect it in Settings → Bots and it will pick this up.`,
      offline: (bot: string) =>
        `${bot} is offline. It will pick this up when its host listens again.`,
    },
    section: {
      title: "Bots",
      description:
        "Members that answer when you mention them in chat, run by a Claude Code session or a server you connect.",
      newBot: "New bot",
      loadFailed: "Couldn't load bots.",
      tryAgain: "Try again",
      name: "Name",
      owner: "Owner",
      status: "Status",
      actions: "Actions",
      botBadge: "Bot",
      you: "You",
      connect: "Connect",
      connectLabel: (bot: string) => `Connect ${bot}`,
      deleteLabel: (bot: string) => `Delete ${bot}`,
      hostPrefix: "Host ",
      disconnect: "Disconnect",
      disconnectLabel: (host: string, bot: string) =>
        `Disconnect ${host} from ${bot}`,
      empty: "No bots yet. Create one, connect it, and mention it in a channel.",
      createFailed: "Couldn't create the bot",
      deleted: "Bot deleted",
      deleteFailed: "Couldn't delete the bot",
      disconnected: (host: string, bot: string) =>
        `${host} disconnected from ${bot}`,
      disconnectFailed: "Couldn't disconnect the host",
      createDescription:
        "A bot is a member of this workspace with your access. You manage it; workspace owners can too.",
      botName: "Bot name",
      botNamePlaceholder: "e.g. helper",
      botNameHint:
        "Lowercase letters, numbers and hyphens, 2 to 32 characters. People mention it as @name.",
      invokers: "Who will mention this bot?",
      justMe: "Just me",
      anyMember: "Any member",
      anyMemberHint: "Available with team bots",
      cancel: "Cancel",
      create: "Create",
      disconnectTitle: (host: string) => `Disconnect ${host}`,
      disconnectDescription: (bot: string | null) =>
        `Its key stops working right away, and it can no longer answer as ${
          bot ?? "the bot"
        }. The bot and its other hosts keep running. To use this machine again, connect it with a new code.`,
      deleteTitle: (bot: string) => `Delete ${bot}`,
      deleteDescription:
        "The bot leaves the workspace and every connected host stops working right away. Its messages stay, under its name. This can't be undone.",
      delete: "Delete",
    },
    connect: {
      title: (bot: string) => `Connect ${bot}`,
      answers: (bot: string) =>
        `${bot} answers when its owner mentions it or writes to it.`,
      runThis:
        "Run this in the Claude Code session that will answer as the bot. The code works once.",
      listeningOn: (bot: string, host: string) =>
        `${bot} is listening on ${host}.`,
      listening: (bot: string) => `${bot} is listening.`,
      paired: (host: string) =>
        `Paired with ${host}. Waiting for it to start listening…`,
      copied: "Copied",
      copy: "Copy",
      expired: "This code has expired. Get a new one.",
      expiresIn: (left: string) => `Expires in ${left}.`,
      needsBefore: "Needs the Wafflebase plugin in Claude Code and the",
      needsAfter: (server: string) => ` CLI signed in to ${server}.`,
      setupGuide: "Setup guide",
      resumeBefore: "A session that listened before resumes with",
      resumeAfter: ", no code needed.",
      pairScript: "Pair a script instead",
      /** The three commands arrive as keyed `<code>` elements. */
      noRunner: (next: ReactNode, reply: ReactNode, complete: ReactNode) => [
        "There is no always-on runner yet. A paired script answers with ",
        next,
        ", ",
        reply,
        " and ",
        complete,
        ".",
      ],
      failed: "Couldn't create a pairing code. Try again with New code.",
      unknown: "Couldn't load this bot.",
      tryAgain: "Try again",
      gone: "This bot no longer exists. Someone deleted it.",
      connectAnother: "Connect another host",
      message: (bot: string) => `Message ${bot}`,
      newCode: "New code",
      done: "Done",
      pairFailed: "Couldn't create a pairing code",
      dmFailed: "Couldn't open the conversation",
      copyFailed: "Couldn't copy. Select the line and copy it.",
    },
  },
  ko: {
    status: {
      notConnected: "연결 안 됨",
      listening: "수신 대기 중",
      offline: "오프라인",
      offlineSince: (ago: string) => `오프라인 · 마지막 확인 ${ago}`,
      pairedNotListening: "페어링됨, 아직 수신 대기 전",
      ownerOnly: "소유자만",
    },
    reach: {
      onlyOwner: (owner: string, bot: string) =>
        `${owner} 님만 ${bot}에게 작업을 줄 수 있어서, 내게는 응답하지 않습니다.`,
      noOwner: (bot: string) => `${bot}은(는) 소유자가 없어서 응답하지 않습니다.`,
      notConnected: (bot: string) =>
        `${bot}이(가) 연결되어 있지 않습니다. 설정 → 봇에서 연결하면 이 메시지를 처리합니다.`,
      offline: (bot: string) =>
        `${bot}이(가) 오프라인입니다. 호스트가 다시 수신 대기하면 이 메시지를 처리합니다.`,
    },
    section: {
      title: "봇",
      description:
        "채팅에서 멘션하면 응답하는 멤버입니다. 내가 연결한 Claude Code 세션이나 서버가 실행합니다.",
      newBot: "새 봇",
      loadFailed: "봇을 불러오지 못했습니다.",
      tryAgain: "다시 시도",
      name: "이름",
      owner: "소유자",
      status: "상태",
      actions: "작업",
      botBadge: "봇",
      you: "나",
      connect: "연결",
      connectLabel: (bot: string) => `${bot} 연결`,
      deleteLabel: (bot: string) => `${bot} 삭제`,
      hostPrefix: "호스트 ",
      disconnect: "연결 해제",
      disconnectLabel: (host: string, bot: string) =>
        `${bot}에서 ${host} 연결 해제`,
      empty: "아직 봇이 없습니다. 봇을 만들고 연결한 다음 채널에서 멘션하세요.",
      createFailed: "봇을 만들지 못했습니다",
      deleted: "봇을 삭제했습니다",
      deleteFailed: "봇을 삭제하지 못했습니다",
      disconnected: (host: string, bot: string) =>
        `${bot}에서 ${host} 연결을 해제했습니다`,
      disconnectFailed: "호스트 연결을 해제하지 못했습니다",
      createDescription:
        "봇은 나와 같은 액세스 권한을 가진 이 워크스페이스의 멤버입니다. 내가 관리하며, 워크스페이스 소유자도 관리할 수 있습니다.",
      botName: "봇 이름",
      botNamePlaceholder: "예: helper",
      botNameHint:
        "영문 소문자, 숫자, 하이픈으로 2~32자. 사람들은 @이름으로 멘션합니다.",
      invokers: "누가 이 봇을 멘션하나요?",
      justMe: "나만",
      anyMember: "모든 멤버",
      anyMemberHint: "팀 봇에서 사용 가능",
      cancel: "취소",
      create: "만들기",
      disconnectTitle: (host: string) => `${host} 연결 해제`,
      disconnectDescription: (bot: string | null) =>
        `이 호스트의 키는 즉시 작동을 멈추고, 더 이상 ${
          bot ?? "봇"
        }(으)로 응답할 수 없습니다. 봇과 다른 호스트는 계속 실행됩니다. 이 컴퓨터를 다시 쓰려면 새 코드로 연결하세요.`,
      deleteTitle: (bot: string) => `${bot} 삭제`,
      deleteDescription:
        "봇이 워크스페이스에서 나가고, 연결된 모든 호스트가 즉시 작동을 멈춥니다. 봇의 메시지는 봇 이름으로 남습니다. 이 작업은 되돌릴 수 없습니다.",
      delete: "삭제",
    },
    connect: {
      title: (bot: string) => `${bot} 연결`,
      answers: (bot: string) =>
        `${bot}은(는) 소유자가 멘션하거나 메시지를 보내면 응답합니다.`,
      runThis:
        "봇으로 응답할 Claude Code 세션에서 이 명령을 실행하세요. 코드는 한 번만 쓸 수 있습니다.",
      listeningOn: (bot: string, host: string) =>
        `${bot}이(가) ${host}에서 수신 대기 중입니다.`,
      listening: (bot: string) => `${bot}이(가) 수신 대기 중입니다.`,
      paired: (host: string) =>
        `${host}와(과) 페어링했습니다. 수신 대기를 시작하기를 기다리는 중…`,
      copied: "복사됨",
      copy: "복사",
      expired: "이 코드는 만료되었습니다. 새 코드를 받으세요.",
      expiresIn: (left: string) => `${left} 후 만료됩니다.`,
      needsBefore: "Claude Code의 Wafflebase 플러그인과",
      needsAfter: (server: string) => ` CLI가 ${server}에 로그인되어 있어야 합니다.`,
      setupGuide: "설정 가이드",
      resumeBefore: "이전에 수신 대기했던 세션은",
      resumeAfter: "(으)로 코드 없이 다시 시작합니다.",
      pairScript: "대신 스크립트 페어링",
      noRunner: (next: ReactNode, reply: ReactNode, complete: ReactNode) => [
        "아직 상시 실행 러너는 없습니다. 페어링한 스크립트는 ",
        next,
        ", ",
        reply,
        ", ",
        complete,
        " 명령으로 응답합니다.",
      ],
      failed: "페어링 코드를 만들지 못했습니다. 새 코드로 다시 시도하세요.",
      unknown: "이 봇을 불러오지 못했습니다.",
      tryAgain: "다시 시도",
      gone: "이 봇은 더 이상 존재하지 않습니다. 누군가 삭제했습니다.",
      connectAnother: "다른 호스트 연결",
      message: (bot: string) => `${bot}에게 메시지 보내기`,
      newCode: "새 코드",
      done: "완료",
      pairFailed: "페어링 코드를 만들지 못했습니다",
      dmFailed: "대화를 열지 못했습니다",
      copyFailed: "복사하지 못했습니다. 줄을 선택해 복사하세요.",
    },
  },
});
