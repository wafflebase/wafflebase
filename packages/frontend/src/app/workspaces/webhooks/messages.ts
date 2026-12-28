import { defineMessages } from "@wafflebase/core/i18n";

/**
 * Webhook copy shared by the settings section and the detail page: the
 * failure sentences (`webhook-copy.ts`), the event picker, the form, the
 * list, the create dialog, the test result and the remove-member dialog.
 */
export const webhooksMessages = defineMessages({
  en: {
    urlError: {
      privateAddress: (address: string | null) =>
        `This address resolves to a private network${
          address ? ` (${address})` : ""
        }. Your server administrator can allow it by adding the range to WAFFLEBASE_WEBHOOK_ALLOWED_CIDRS.`,
      schemeNotAllowed:
        "Webhook URLs must use https://. Your server administrator can allow http:// with WAFFLEBASE_WEBHOOK_ALLOW_HTTP=true.",
      schemeHttpsOnly: "Webhook URLs must use https://.",
      invalidUrl:
        "That isn't a complete URL. It should look like https://example.com/hooks/wafflebase.",
      dnsFailed:
        "The host name couldn't be resolved. Check it for typos, or that it is reachable from this server.",
      redirect:
        "The endpoint answered with a redirect. Webhooks never follow redirects, so use the final URL.",
      timeout: "The endpoint didn't answer within 10 seconds.",
      tooLarge: "The endpoint's response was too large.",
      network: "Couldn't connect to the endpoint.",
      unreachable: "Couldn't reach the endpoint.",
    },
    testResult: {
      answered: (status: number, latency: string | null) =>
        `Your endpoint answered ${status}${latency ? ` in ${latency}` : ""}.`,
      answeredNot2xx: (status: number, latency: string | null) =>
        `Your endpoint answered ${status}${
          latency ? ` in ${latency}` : ""
        }. Only a 2xx response counts as delivered.`,
      delivered: "Test event delivered",
      notDelivered: "Test event not delivered",
      savedAnyway:
        "The webhook is saved and active. Deliveries are retried for about a day, so you can finish the receiver first.",
    },
    duration: {
      ms: (ms: number) => `${ms} ms`,
      seconds: (s: string) => `${s} s`,
    },
    status: {
      active: "Active",
      off: "Off",
      offFailing: "Off · failing",
      offGone: "Off · endpoint gone",
      offCreatorLeft: "Off · creator left",
      offCreatorSuspended: "Off · creator suspended",
    },
    disabled: {
      failing: (lastStatus: number | null) =>
        `Turned off automatically after 3 days of failed deliveries.${
          lastStatus !== null ? ` Last response: ${lastStatus}.` : ""
        }`,
      gone: "Turned off because the endpoint answered 410 Gone, which means it no longer wants deliveries.",
      creatorRemoved:
        "Turned off because the person who created it left the workspace or is no longer an owner. Re-enabling it makes you its owner.",
      creatorSuspended:
        "Turned off because the account that created it was suspended. Re-enabling it makes you its owner.",
      manual: "Turned off by an owner. Nothing is sent while it is off.",
      other: "This webhook is off. Nothing is sent while it is off.",
    },
    time: {
      aMoment: "a moment",
      minutes: (n: number) => `${n} min`,
      hours: (n: number) => `${n} h`,
      justNow: "just now",
      minutesAgo: (n: number) => `${n} min ago`,
      hoursAgo: (n: number) => `${n} h ago`,
    },
    removal: {
      privateChannels: (n: number, isSelf: boolean) =>
        `${n === 1 ? "1 private channel" : `${n} private channels`} only ${
          isSelf ? "you" : "they"
        } belonged to will be deleted, messages included.`,
      webhooks: (n: number, isSelf: boolean) =>
        `${n === 1 ? "1 webhook" : `${n} webhooks`} ${
          isSelf ? "you" : "they"
        } created will be turned off.`,
      bots: (n: number, isSelf: boolean) =>
        `${n === 1 ? "1 bot" : `${n} bots`} ${
          isSelf ? "you" : "they"
        } own will be deleted, and every host connected to ${
          n === 1 ? "it" : "them"
        } disconnected.`,
      leaveTitle: "Leave workspace",
      removeTitle: (username: string) => `Remove ${username}`,
      leaveDescription:
        "You'll lose access to this workspace and its documents.",
      removeDescription: (username: string | null) =>
        `${username ?? "They"} will lose access to this workspace and its documents.`,
      checking: "Checking what this affects",
      checkFailed: (isSelf: boolean): string =>
        isSelf
          ? "Couldn't check what else this affects. Private channels only you belong to may be deleted, and webhooks you created turned off."
          : "Couldn't check what else this affects. Private channels only they belong to may be deleted, and webhooks they created turned off.",
      leave: "Leave",
      remove: "Remove",
    },
    presets: {
      channel: {
        label: "Post to a team channel",
        description: "New, moved and trashed documents. Pair it with a folder.",
      },
      backup: {
        label: "Back up or index documents",
        description: "Content changes, renames, and the trash lifecycle.",
      },
      members: {
        label: "Sync members",
        description: "People joining and leaving the workspace.",
      },
      everything: {
        label: "Everything",
        description: "Every event, including ones added later.",
      },
    },
    eventGroups: {
      documents: "Documents",
      folders: "Folders",
      members: "Members",
    },
    events: {
      "document.created": "Created",
      "document.renamed": "Renamed",
      "document.moved": "Moved",
      "document.content_updated": "Content updated",
      "document.trashed": "Moved to trash",
      "document.restored": "Restored",
      "document.deleted": "Deleted permanently",
      "folder.created": "Created",
      "folder.updated": "Renamed or moved",
      "folder.deleted": "Deleted",
      "member.joined": "Joined",
      "member.removed": "Removed",
    },
    contentUpdatedHint:
      "Arrives about a minute after editing pauses, at most 5 minutes.",
    allEvents: "All events",
    eventCount: (n: number) => (n === 1 ? "1 event" : `${n} events`),
    formProblem: {
      name: "Give the webhook a name.",
      url: "Enter the URL to send events to.",
      events: "Pick at least one event.",
      folders: "Pick at least one folder, or send events from every folder.",
    },
    form: {
      name: "Name",
      namePlaceholder: "e.g. Zapier → weekly report",
      url: "URL",
      events: "Events",
      purpose: "What is this webhook for?",
      limitFolders: "Only documents in some folders",
      limitFoldersHint:
        "Applies to document events. A document counts when it sits directly in a chosen folder.",
      loadingFolders: "Loading folders…",
      noFolders: "This workspace has no folders yet.",
    },
    section: {
      title: "Webhooks",
      descriptionManage:
        "Send workspace events to another service as they happen. Only owners can add or change webhooks.",
      descriptionView:
        "Services this workspace sends its events to. Only owners can add or change them.",
      add: "Add webhook",
      loadFailed: "Couldn't load webhooks.",
      tryAgain: "Try again",
      offOnServer: "Webhooks are off on this server.",
      offOnServerAdminBefore:
        "Webhooks are off on this server. An administrator can enable them with",
      offOnServerAdminAfter: ".",
      empty: "No webhooks yet.",
      noDeliveries: "No deliveries yet",
      noResponse: "No response",
    },
    create: {
      added: "Webhook added",
      sentTest: (host: string) => `We sent ${host} a signed test event.`,
      viewSecret: "View signing secret",
      done: "Done",
      title: "Add webhook",
      description:
        "Workspace events are sent as signed POST requests to your URL.",
      cancel: "Cancel",
      saving: "Saving…",
      saveAndTest: "Save and send test",
      createFailed: "Couldn't create the webhook",
    },
  },
  ko: {
    urlError: {
      privateAddress: (address: string | null) =>
        `이 주소는 사설 네트워크${
          address ? `(${address})` : ""
        }로 연결됩니다. 서버 관리자가 WAFFLEBASE_WEBHOOK_ALLOWED_CIDRS에 해당 범위를 추가하면 허용할 수 있습니다.`,
      schemeNotAllowed:
        "웹훅 URL은 https://를 사용해야 합니다. 서버 관리자가 WAFFLEBASE_WEBHOOK_ALLOW_HTTP=true로 http://를 허용할 수 있습니다.",
      schemeHttpsOnly: "웹훅 URL은 https://를 사용해야 합니다.",
      invalidUrl:
        "완전한 URL이 아닙니다. https://example.com/hooks/wafflebase 형식이어야 합니다.",
      dnsFailed:
        "호스트 이름을 확인하지 못했습니다. 오타가 없는지, 이 서버에서 접근할 수 있는지 확인하세요.",
      redirect:
        "엔드포인트가 리디렉션으로 응답했습니다. 웹훅은 리디렉션을 따르지 않으므로 최종 URL을 사용하세요.",
      timeout: "엔드포인트가 10초 안에 응답하지 않았습니다.",
      tooLarge: "엔드포인트의 응답이 너무 큽니다.",
      network: "엔드포인트에 연결하지 못했습니다.",
      unreachable: "엔드포인트에 도달하지 못했습니다.",
    },
    testResult: {
      answered: (status: number, latency: string | null) =>
        `엔드포인트 응답: ${status}${latency ? ` (${latency})` : ""}.`,
      answeredNot2xx: (status: number, latency: string | null) =>
        `엔드포인트 응답: ${status}${
          latency ? ` (${latency})` : ""
        }. 2xx 응답만 전달된 것으로 간주합니다.`,
      delivered: "테스트 이벤트 전달됨",
      notDelivered: "테스트 이벤트 전달 안 됨",
      savedAnyway:
        "웹훅은 저장되어 활성 상태입니다. 전송은 약 하루 동안 재시도되므로 수신 측을 먼저 완성해도 됩니다.",
    },
    duration: {
      ms: (ms: number) => `${ms}ms`,
      seconds: (s: string) => `${s}초`,
    },
    status: {
      active: "활성",
      off: "꺼짐",
      offFailing: "꺼짐 · 실패",
      offGone: "꺼짐 · 엔드포인트 없음",
      offCreatorLeft: "꺼짐 · 만든 사람 나감",
      offCreatorSuspended: "꺼짐 · 만든 사람 정지됨",
    },
    disabled: {
      failing: (lastStatus: number | null) =>
        `3일 동안 전송에 실패해 자동으로 꺼졌습니다.${
          lastStatus !== null ? ` 마지막 응답: ${lastStatus}.` : ""
        }`,
      gone: "엔드포인트가 410 Gone으로 응답해 꺼졌습니다. 더 이상 전송을 원하지 않는다는 뜻입니다.",
      creatorRemoved:
        "만든 사람이 워크스페이스를 떠났거나 더 이상 소유자가 아니어서 꺼졌습니다. 다시 켜면 내가 소유자가 됩니다.",
      creatorSuspended:
        "만든 사람의 계정이 정지되어 꺼졌습니다. 다시 켜면 내가 소유자가 됩니다.",
      manual: "소유자가 껐습니다. 꺼져 있는 동안에는 아무것도 전송되지 않습니다.",
      other: "이 웹훅은 꺼져 있습니다. 꺼져 있는 동안에는 아무것도 전송되지 않습니다.",
    },
    time: {
      aMoment: "잠시",
      minutes: (n: number) => `${n}분`,
      hours: (n: number) => `${n}시간`,
      justNow: "방금",
      minutesAgo: (n: number) => `${n}분 전`,
      hoursAgo: (n: number) => `${n}시간 전`,
    },
    removal: {
      privateChannels: (n: number, isSelf: boolean) =>
        `${isSelf ? "나만" : "이 멤버만"} 속한 비공개 채널 ${n}개가 메시지와 함께 삭제됩니다.`,
      webhooks: (n: number, isSelf: boolean) =>
        `${isSelf ? "내가" : "이 멤버가"} 만든 웹훅 ${n}개가 꺼집니다.`,
      bots: (n: number, isSelf: boolean) =>
        `${isSelf ? "내가" : "이 멤버가"} 소유한 봇 ${n}개가 삭제되고, 연결된 모든 호스트의 연결이 끊어집니다.`,
      leaveTitle: "워크스페이스 나가기",
      removeTitle: (username: string) => `${username} 내보내기`,
      leaveDescription:
        "이 워크스페이스와 문서에 더 이상 액세스할 수 없게 됩니다.",
      removeDescription: (username: string | null) =>
        username
          ? `${username} 님은 이 워크스페이스와 문서에 더 이상 액세스할 수 없게 됩니다.`
          : "이 멤버는 이 워크스페이스와 문서에 더 이상 액세스할 수 없게 됩니다.",
      checking: "영향을 받는 항목 확인 중",
      checkFailed: (isSelf: boolean): string =>
        isSelf
          ? "영향을 받는 다른 항목을 확인하지 못했습니다. 나만 속한 비공개 채널이 삭제되고, 내가 만든 웹훅이 꺼질 수 있습니다."
          : "영향을 받는 다른 항목을 확인하지 못했습니다. 이 멤버만 속한 비공개 채널이 삭제되고, 이 멤버가 만든 웹훅이 꺼질 수 있습니다.",
      leave: "나가기",
      remove: "내보내기",
    },
    presets: {
      channel: {
        label: "팀 채널에 게시",
        description: "새로 만들거나 이동하거나 휴지통으로 보낸 문서. 폴더와 함께 쓰세요.",
      },
      backup: {
        label: "문서 백업 또는 색인",
        description: "내용 변경, 이름 바꾸기, 휴지통 이동과 복원·삭제.",
      },
      members: {
        label: "멤버 동기화",
        description: "워크스페이스에 들어오고 나가는 사람.",
      },
      everything: {
        label: "모든 이벤트",
        description: "나중에 추가되는 이벤트를 포함한 모든 이벤트.",
      },
    },
    eventGroups: {
      documents: "문서",
      folders: "폴더",
      members: "멤버",
    },
    events: {
      "document.created": "생성됨",
      "document.renamed": "이름 바뀜",
      "document.moved": "이동됨",
      "document.content_updated": "내용 변경됨",
      "document.trashed": "휴지통으로 이동됨",
      "document.restored": "복원됨",
      "document.deleted": "영구 삭제됨",
      "folder.created": "생성됨",
      "folder.updated": "이름 바뀜 또는 이동됨",
      "folder.deleted": "삭제됨",
      "member.joined": "참여함",
      "member.removed": "내보내짐",
    },
    contentUpdatedHint:
      "편집이 멈추고 약 1분 뒤에 도착하며, 늦어도 5분 안에 도착합니다.",
    allEvents: "모든 이벤트",
    eventCount: (n: number) => `이벤트 ${n}개`,
    formProblem: {
      name: "웹훅 이름을 입력하세요.",
      url: "이벤트를 보낼 URL을 입력하세요.",
      events: "이벤트를 하나 이상 선택하세요.",
      folders: "폴더를 하나 이상 선택하거나, 모든 폴더의 이벤트를 보내세요.",
    },
    form: {
      name: "이름",
      namePlaceholder: "예: Zapier → 주간 보고서",
      url: "URL",
      events: "이벤트",
      purpose: "이 웹훅의 용도는 무엇인가요?",
      limitFolders: "일부 폴더의 문서만",
      limitFoldersHint:
        "문서 이벤트에 적용됩니다. 선택한 폴더 바로 안에 있는 문서만 해당합니다.",
      loadingFolders: "폴더를 불러오는 중…",
      noFolders: "이 워크스페이스에는 아직 폴더가 없습니다.",
    },
    section: {
      title: "웹훅",
      descriptionManage:
        "워크스페이스 이벤트가 발생하는 즉시 다른 서비스로 보냅니다. 웹훅은 소유자만 추가하거나 변경할 수 있습니다.",
      descriptionView:
        "이 워크스페이스가 이벤트를 보내는 서비스입니다. 소유자만 추가하거나 변경할 수 있습니다.",
      add: "웹훅 추가",
      loadFailed: "웹훅을 불러오지 못했습니다.",
      tryAgain: "다시 시도",
      offOnServer: "이 서버에서는 웹훅이 꺼져 있습니다.",
      offOnServerAdminBefore:
        "이 서버에서는 웹훅이 꺼져 있습니다. 관리자가",
      offOnServerAdminAfter: " 설정으로 켤 수 있습니다.",
      empty: "아직 웹훅이 없습니다.",
      noDeliveries: "아직 전송 없음",
      noResponse: "응답 없음",
    },
    create: {
      added: "웹훅을 추가했습니다",
      sentTest: (host: string) => `${host}에 서명된 테스트 이벤트를 보냈습니다.`,
      viewSecret: "서명 시크릿 보기",
      done: "완료",
      title: "웹훅 추가",
      description:
        "워크스페이스 이벤트를 서명된 POST 요청으로 내 URL에 보냅니다.",
      cancel: "취소",
      saving: "저장 중…",
      saveAndTest: "저장하고 테스트 보내기",
      createFailed: "웹훅을 만들지 못했습니다",
    },
  },
});
