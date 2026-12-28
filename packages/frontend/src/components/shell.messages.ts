import { defineMessages } from "@wafflebase/core/i18n";
import type { JumpHint } from "@/components/jump-hint";

/** Picks the wording for each kind of jump target; a string is a cell. */
function byHint<T>(
  hint: JumpHint,
  words: { view: T; cursor: T; cell: (ref: string) => T },
): T {
  return typeof hint === "string" ? words.cell(hint) : words[hint.kind];
}

/**
 * The app shell around every page: sidebar, account menu, site header,
 * presence, sign-in form, and the loading / offline / crash screens.
 */
export const shellMessages = defineMessages({
  en: {
    common: {
      back: "Back",
      forward: "Forward",
      cancel: "Cancel",
      create: "Create",
      tryAgain: "Try again",
      tryingAgain: "Trying again…",
      loading: "Loading…",
    },
    sidebar: {
      selectWorkspace: "Select workspace",
      currentWorkspace: "Current workspace",
      newWorkspace: "New workspace",
      createWorkspace: "Create workspace",
      workspaceName: "Workspace name",
      reorderWorkspace: (name: string) => `Reorder ${name}`,
      reorderFailed: "Couldn't save the new workspace order. Try again.",
      reorder: {
        instructions:
          "To reorder, press Space or Enter. Use the arrow keys to move, Space or Enter to drop, Escape to cancel.",
        pickedUp: (name: string, pos: number, total: number) =>
          `Picked up ${name}, position ${pos} of ${total}.`,
        moved: (name: string, pos: number, total: number) =>
          `${name} moved to position ${pos} of ${total}.`,
        dropped: (name: string, pos: number, total: number) =>
          `${name} dropped at position ${pos} of ${total}.`,
        cancelled: (name: string) => `Reorder cancelled. ${name} is back where it was.`,
      },
    },
    account: {
      settings: "Account settings",
      documentation: "Documentation",
      signOut: "Sign out",
      changeServer: "Change server…",
      admin: "Admin",
      templateReview: "Template review",
      reportedContent: "Reported content",
      waiting: (count: number) => `${count} waiting`,
      accounts: "Accounts",
      adminWaiting: "Admin items waiting",
      recordViews: "Record my document views",
      recordViewsHint:
        "Adds your opens to workspace view counts. Your name is never shown.",
      recordViewsFailed: "Couldn't change your setting.",
    },
    header: {
      documentTitle: "Document title",
      rename: (title: string) => `Rename "${title}"`,
      renameFailed: (title: string) => `Couldn't rename to "${title}"`,
      checkConnection: "Check your connection and try again.",
      moreActions: "More document actions",
      more: "More",
      panels: {
        comments: { menu: "Comments", show: "Show comments", hide: "Hide comments" },
        history: {
          menu: "Version history",
          show: "Show version history",
          hide: "Hide version history",
        },
        chat: { menu: "Chat", show: "Show chat", hide: "Hide chat" },
      },
      withUnread: (name: string, n: number) => `${name} (${n} unread)`,
      unreadSuffix: (n: number) => `, ${n} unread`,
    },
    presence: {
      collaborators: "Collaborators",
      collaboratorsOnlyYou: "Collaborators: only you",
      collaboratorsOne: (name: string) => `Collaborators: ${name}`,
      collaboratorsMany: (lead: string, others: number) =>
        `Collaborators: ${lead} and ${others === 1 ? "1 other" : `${others} others`}`,
      you: (name: string) => `${name} (you)`,
      jumpTo: (name: string, hint: JumpHint) =>
        byHint(hint, {
          view: `${name}, jump to their view`,
          cursor: `${name}, jump to their cursor`,
          cell: (ref) => `${name}, jump to ${ref}`,
        }),
      clickToJump: (hint: JumpHint) =>
        byHint(hint, {
          view: "Click to jump to their view",
          cursor: "Click to jump to their cursor",
          cell: (ref) => `Click to jump to ${ref}`,
        }),
      jump: (hint: JumpHint) =>
        byHint(hint, {
          view: "Jump to their view",
          cursor: "Jump to their cursor",
          cell: (ref) => `Jump to ${ref}`,
        }),
      hint: (hint: JumpHint) =>
        byHint(hint, {
          view: "Their view",
          cursor: "Their cursor",
          cell: (ref) => ref,
        }),
      showMore: (n: number) => `Show ${n} more users`,
      moreUsers: "More users",
    },
    online: {
      online: (n: number) => `Online · ${n}`,
      offline: (n: number) => `Offline · ${n}`,
      hint: "People with Wafflebase open",
      onlyYou: "Only you so far",
      invite: "Invite",
      noOneElse: "No one else is online",
      more: (n: number) => `+${n} more`,
      states: { active: "active", away: "away", offline: "offline" },
      rowLabel: (name: string, status: string) =>
        `${name}, ${status.toLowerCase()}`,
    },
    chunk: {
      partFailed: "Part of this page couldn't be loaded.",
      namedFailed: (what: string) => `${what} couldn't be loaded.`,
      reloadHint: "Reload the page to try again.",
    },
    shortcuts: {
      title: "Keyboard shortcuts",
    },
    login: {
      invited: "You've been invited",
      title: "Sign in to Wafflebase",
      invitedBody: (providers: string) =>
        `Sign in with your ${providers} account to join the workspace.`,
      body: (providers: string) =>
        `Use your ${providers} account. Signing in for the first time creates your workspace.`,
      providerList: (names: string[]) =>
        names.length <= 1
          ? names.join("")
          : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`,
      continueWithGoogle: "Continue with Google",
      continueWithApple: "Continue with Apple",
      continueWith: (provider: string) => `Continue with ${provider}`,
      oidcUseBrowser: (provider: string) =>
        `This server signs in with ${provider}, which the app doesn't support yet. Open it in a web browser.`,
      continueWithGitHub: "Continue with GitHub",
      reviewToggle: "Sign in with a review account",
      reviewHint: "For app-directory reviewers. Accounts expire automatically.",
      reviewEmail: "Review account email",
      password: "Password",
      signIn: "Sign in",
      localBody:
        "Sign in to your account. If you don't have one, ask a teammate for an invite link.",
      localInvitedBody: "Sign in or create an account to join the workspace.",
      localUseBrowser:
        "This server signs in with a password, which the app doesn't support yet. Open it in a web browser.",
      name: "Name",
      email: "Email",
      passwordHint: (min: number) => `At least ${min} characters.`,
      createAccount: "Create account",
      haveAccount: "I already have an account",
      needAccount: "I need an account",
      errors: {
        state:
          "That sign-in link expired or was started in another tab. Sign in again.",
        unverifiedEmail:
          "That account has no verified email address. Verify your address with the provider, then sign in again.",
        noEmail:
          "That account did not share an email address, which Wafflebase signs you in by. Try the other provider.",
        emailConflict:
          "An account already exists for that email address under the other sign-in provider. Sign in with that provider once, and this one will work too.",
        botAccount:
          "That account belongs to a workspace bot, which cannot sign in. Sign in with your own account.",
        desktopSession:
          "The desktop app could not finish signing you in. Sign in again.",
        oauthDenied: "Sign-in was cancelled. Sign in again when you are ready.",
        signupRestricted:
          "This server limits who can create an account. Ask a teammate for an invite link, or ask your administrator which email addresses can sign up.",
        accountSuspended:
          "This account has been suspended. Ask your administrator to restore it.",
        oidcFailed:
          "Your sign-in could not be verified. Sign in again, or ask your administrator if it keeps happening.",
        oidcUnavailable:
          "The sign-in service can't be reached right now. Try again in a few minutes.",
        oidcIdentityConflict:
          "The account for that email address belongs to a different identity. Ask your administrator for help.",
        appleFailed: "Apple could not confirm that sign-in. Sign in again.",
        reviewLoginFailed:
          "That review account email or password is incorrect.",
        localLoginFailed: "That email or password is incorrect.",
        localTooManyAttempts: "Too many attempts. Wait a minute, then try again.",
        localInviteInvalid:
          "That invite link has expired or was revoked. Ask your teammate for a new one.",
        localSignupInvalid:
          "Enter your name, a valid email address and a password of at least 10 characters.",
        localEmailTaken:
          "An account already exists for that email address. Sign in to join the workspace.",
        generic: "That sign-in could not be completed. Sign in again.",
      },
    },
  },
  ko: {
    common: {
      back: "뒤로",
      forward: "앞으로",
      cancel: "취소",
      create: "만들기",
      tryAgain: "다시 시도",
      tryingAgain: "다시 시도하는 중…",
      loading: "불러오는 중…",
    },
    sidebar: {
      selectWorkspace: "워크스페이스 선택",
      currentWorkspace: "현재 워크스페이스",
      newWorkspace: "새 워크스페이스",
      createWorkspace: "워크스페이스 만들기",
      workspaceName: "워크스페이스 이름",
      reorderWorkspace: (name: string) => `‘${name}’ 순서 바꾸기`,
      reorderFailed: "워크스페이스 순서를 저장하지 못했습니다. 다시 시도하세요.",
      reorder: {
        instructions:
          "순서를 바꾸려면 Space 또는 Enter를 누르세요. 화살표 키로 옮기고 Space 또는 Enter로 놓으며, Escape로 취소합니다.",
        pickedUp: (name: string, pos: number, total: number) =>
          `‘${name}’을(를) 집었습니다. ${total}개 중 ${pos}번째.`,
        moved: (name: string, pos: number, total: number) =>
          `‘${name}’을(를) ${total}개 중 ${pos}번째로 옮겼습니다.`,
        dropped: (name: string, pos: number, total: number) =>
          `‘${name}’을(를) ${total}개 중 ${pos}번째에 놓았습니다.`,
        cancelled: (name: string) => `순서 바꾸기를 취소했습니다. ‘${name}’은(는) 제자리에 있습니다.`,
      },
    },
    account: {
      settings: "계정 설정",
      documentation: "도움말",
      signOut: "로그아웃",
      changeServer: "서버 변경…",
      admin: "관리",
      templateReview: "템플릿 검토",
      reportedContent: "신고된 콘텐츠",
      waiting: (count: number) => `대기 ${count}건`,
      accounts: "계정",
      adminWaiting: "처리할 관리 항목 있음",
      recordViews: "내 문서 조회 기록",
      recordViewsHint:
        "내가 연 기록을 워크스페이스 조회수에 더합니다. 이름은 표시되지 않습니다.",
      recordViewsFailed: "설정을 바꾸지 못했습니다.",
    },
    header: {
      documentTitle: "문서 제목",
      rename: (title: string) => `‘${title}’ 이름 바꾸기`,
      renameFailed: (title: string) => `‘${title}’(으)로 이름을 바꾸지 못했습니다`,
      checkConnection: "연결 상태를 확인하고 다시 시도하세요.",
      moreActions: "문서 작업 더보기",
      more: "더보기",
      panels: {
        comments: { menu: "댓글", show: "댓글 표시", hide: "댓글 숨기기" },
        history: {
          menu: "버전 기록",
          show: "버전 기록 표시",
          hide: "버전 기록 숨기기",
        },
        chat: { menu: "채팅", show: "채팅 표시", hide: "채팅 숨기기" },
      },
      withUnread: (name: string, n: number) => `${name} (읽지 않음 ${n}개)`,
      unreadSuffix: (n: number) => `, 읽지 않음 ${n}개`,
    },
    presence: {
      collaborators: "공동 작업자",
      collaboratorsOnlyYou: "공동 작업자: 나만 있음",
      collaboratorsOne: (name: string) => `공동 작업자: ${name}`,
      collaboratorsMany: (lead: string, others: number) =>
        `공동 작업자: ${lead} 외 ${others}명`,
      you: (name: string) => `${name} (나)`,
      jumpTo: (name: string, hint: JumpHint) =>
        byHint(hint, {
          view: `${name} 님의 화면으로 이동`,
          cursor: `${name} 님의 커서로 이동`,
          cell: (ref) => `${name} 님이 있는 ${ref} 셀로 이동`,
        }),
      clickToJump: (hint: JumpHint) =>
        byHint(hint, {
          view: "클릭하여 이 사용자의 화면으로 이동",
          cursor: "클릭하여 이 사용자의 커서로 이동",
          cell: (ref) => `클릭하여 ${ref} 셀로 이동`,
        }),
      jump: (hint: JumpHint) =>
        byHint(hint, {
          view: "화면으로 이동",
          cursor: "커서로 이동",
          cell: (ref) => `${ref} 셀로 이동`,
        }),
      hint: (hint: JumpHint) =>
        byHint(hint, {
          view: "상대의 화면",
          cursor: "상대의 커서",
          cell: (ref) => `${ref} 셀`,
        }),
      showMore: (n: number) => `사용자 ${n}명 더 보기`,
      moreUsers: "다른 사용자",
    },
    online: {
      online: (n: number) => `온라인 · ${n}`,
      offline: (n: number) => `오프라인 · ${n}`,
      hint: "Wafflebase를 열어 둔 사람",
      onlyYou: "아직 나만 있습니다",
      invite: "초대",
      noOneElse: "온라인인 사람이 없습니다",
      more: (n: number) => `+${n}명 더 보기`,
      states: { active: "활동 중", away: "자리 비움", offline: "오프라인" },
      rowLabel: (name: string, status: string) => `${name}, ${status}`,
    },
    chunk: {
      partFailed: "이 페이지의 일부를 불러오지 못했습니다.",
      namedFailed: (what: string) => `${what}을(를) 불러오지 못했습니다.`,
      reloadHint: "페이지를 새로고침하고 다시 시도하세요.",
    },
    shortcuts: {
      title: "단축키",
    },
    login: {
      invited: "초대를 받았습니다",
      title: "Wafflebase에 로그인",
      invitedBody: (providers: string) =>
        `${providers} 계정으로 로그인하여 워크스페이스에 참여하세요.`,
      body: (providers: string) =>
        `${providers} 계정을 사용하세요. 처음 로그인하면 워크스페이스가 만들어집니다.`,
      providerList: (names: string[]) =>
        names.length <= 1
          ? names.join("")
          : `${names.slice(0, -1).join(", ")} 또는 ${names[names.length - 1]}`,
      continueWithGoogle: "Google로 계속하기",
      continueWithApple: "Apple로 계속하기",
      continueWith: (provider: string) => `${provider} 계정으로 계속하기`,
      oidcUseBrowser: (provider: string) =>
        `이 서버는 ${provider} 계정으로 로그인하며, 앱에서는 아직 지원하지 않습니다. 웹 브라우저에서 여세요.`,
      continueWithGitHub: "GitHub로 계속하기",
      reviewToggle: "검토용 계정으로 로그인",
      reviewHint: "앱 디렉터리 검토자용입니다. 계정은 자동으로 만료됩니다.",
      reviewEmail: "검토용 계정 이메일",
      password: "비밀번호",
      signIn: "로그인",
      localBody:
        "계정으로 로그인하세요. 계정이 없다면 팀원에게 초대 링크를 요청하세요.",
      localInvitedBody: "로그인하거나 계정을 만들어 워크스페이스에 참여하세요.",
      localUseBrowser:
        "이 서버는 비밀번호로 로그인하며, 앱에서는 아직 지원하지 않습니다. 웹 브라우저에서 여세요.",
      name: "이름",
      email: "이메일",
      passwordHint: (min: number) => `${min}자 이상 입력하세요.`,
      createAccount: "계정 만들기",
      haveAccount: "이미 계정이 있습니다",
      needAccount: "계정이 필요합니다",
      errors: {
        state:
          "로그인 링크가 만료되었거나 다른 탭에서 시작되었습니다. 다시 로그인하세요.",
        unverifiedEmail:
          "이 계정에는 인증된 이메일 주소가 없습니다. 제공업체에서 주소를 인증한 후 다시 로그인하세요.",
        noEmail:
          "이 계정이 이메일 주소를 공유하지 않았습니다. Wafflebase는 이메일 주소로 로그인합니다. 다른 제공업체를 사용해 보세요.",
        emailConflict:
          "이 이메일 주소로 다른 로그인 제공업체에 가입된 계정이 이미 있습니다. 해당 제공업체로 한 번 로그인하면 이 제공업체도 사용할 수 있습니다.",
        botAccount:
          "이 계정은 워크스페이스 봇 계정이라 로그인할 수 없습니다. 본인 계정으로 로그인하세요.",
        desktopSession:
          "데스크톱 앱에서 로그인을 완료하지 못했습니다. 다시 로그인하세요.",
        oauthDenied: "로그인이 취소되었습니다. 준비되면 다시 로그인하세요.",
        signupRestricted:
          "이 서버에서는 계정을 만들 수 있는 사람이 제한되어 있습니다. 팀원에게 초대 링크를 요청하거나, 가입할 수 있는 이메일 주소를 관리자에게 문의하세요.",
        accountSuspended:
          "이 계정은 정지되었습니다. 관리자에게 복원을 요청하세요.",
        oidcFailed:
          "로그인을 확인하지 못했습니다. 다시 로그인하세요. 계속 실패하면 관리자에게 문의하세요.",
        oidcUnavailable:
          "지금은 로그인 서비스에 연결할 수 없습니다. 몇 분 뒤에 다시 시도하세요.",
        oidcIdentityConflict:
          "이 이메일 주소의 계정은 다른 사용자에게 연결되어 있습니다. 관리자에게 문의하세요.",
        appleFailed: "Apple에서 로그인을 확인하지 못했습니다. 다시 로그인하세요.",
        reviewLoginFailed:
          "검토용 계정 이메일 또는 비밀번호가 올바르지 않습니다.",
        localLoginFailed: "이메일 또는 비밀번호가 올바르지 않습니다.",
        localTooManyAttempts: "시도 횟수가 너무 많습니다. 1분 뒤에 다시 시도하세요.",
        localInviteInvalid:
          "초대 링크가 만료되었거나 취소되었습니다. 팀원에게 새 링크를 요청하세요.",
        localSignupInvalid:
          "이름, 올바른 이메일 주소, 10자 이상의 비밀번호를 입력하세요.",
        localEmailTaken:
          "이 이메일 주소로 만든 계정이 이미 있습니다. 로그인하여 워크스페이스에 참여하세요.",
        generic: "로그인을 완료하지 못했습니다. 다시 로그인하세요.",
      },
    },
  },
});
