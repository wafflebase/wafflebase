// The Korean edition of the docs site (`/docs/ko/`).
//
// Korean pages live under `ko/`, one per English page at the same path. The
// nav and sidebars are not written twice: `localizeNav` and `localizeSidebar`
// derive them from the English ones, moving each link under `/ko/` and looking
// its label up here. A label with no entry throws, so a page added to the
// English sidebar without its Korean label fails the build.
//
// Labels follow docs/design/i18n-glossary.md. A sidebar label matches the
// page's H1, as on the English site (STYLE.md, "Korean pages").

/** English nav or sidebar label -> Korean. */
export const KO_LABELS = {
  // Top nav and sidebar groups
  "Use Wafflebase": "Wafflebase 사용하기",
  "Work with AI": "AI와 함께 작업하기",
  Build: "개발하기",
  "Self-host": "직접 호스팅하기",
  Files: "파일",
  Collaborate: "공동 작업",
  "Get started": "시작하기",
  "Collaborate & organize": "공동 작업과 정리",
  "Claude Code and MCP": "Claude Code와 MCP",
  "Run it in production": "프로덕션에서 운영하기",
  "Connect agents": "에이전트 연결",
  CLI: "CLI",
  "REST API": "REST API",
  "Events and bots": "이벤트와 봇",
  Overview: "개요",

  // Editors
  Sheets: "스프레드시트",
  Docs: "문서",
  Slides: "프레젠테이션",
  Notes: "노트",
  Board: "보드",
  Boards: "보드",
  Forms: "설문",
  Chat: "채팅",

  // Get started
  "Getting started": "처음 시작하기",
  Concepts: "기본 개념",
  "Keyboard shortcuts": "단축키",
  "Use Wafflebase on a phone": "휴대폰에서 Wafflebase 사용하기",
  "Use the desktop app": "데스크톱 앱 사용하기",
  "Use the iPhone and iPad app": "iPhone 및 iPad 앱 사용하기",
  Troubleshooting: "문제 해결",

  // Collaborate & organize
  "Manage workspaces and members": "워크스페이스와 멤버 관리하기",
  "Share a document": "문서 공유하기",
  "Check who changed access": "액세스 변경 내역 확인하기",
  "Edit together": "함께 편집하기",
  "Comment and mention people": "댓글 달고 멘션하기",
  "Chat with your team": "팀과 채팅하기",
  "Discuss a document in chat": "채팅에서 문서 논의하기",
  "Catch up on chat": "밀린 채팅 따라잡기",
  "Chat formatting and shortcuts": "채팅 서식과 단축키",
  "Report a message and block someone": "메시지 신고하고 사용자 차단하기",
  "Use version history": "버전 기록 사용하기",
  "Use and publish templates": "템플릿 사용하고 게시하기",
  "Organize documents in folders": "폴더로 문서 정리하기",
  "Delete and restore documents": "문서 삭제하고 복원하기",

  // Sheets
  "Build a budget": "예산표 만들기",
  "Edit and format cells": "셀 편집하고 서식 지정하기",
  "Work with rows, columns, and tabs": "행, 열, 탭 다루기",
  "Sort and filter": "정렬하고 필터링하기",
  "Write formulas": "수식 작성하기",
  "Function reference": "함수 참조",
  "Add a chart": "차트 추가하기",
  "Summarize data with a pivot table": "피벗 테이블로 데이터 요약하기",
  "Add checkboxes, dropdowns, and validation": "체크박스, 드롭다운, 데이터 확인 추가하기",
  "Highlight cells with conditional formatting": "조건부 서식으로 셀 강조하기",
  "Connect a database": "데이터베이스 연결하기",
  "Read lakehouse tables": "레이크하우스 테이블 읽기",

  // Docs
  "Write a project proposal": "프로젝트 제안서 작성하기",
  "Format text": "텍스트 서식 지정하기",
  "Use lists and indents": "목록과 들여쓰기 사용하기",
  "Insert and edit tables": "표 삽입하고 편집하기",
  "Add and edit images": "이미지 추가하고 편집하기",
  "Set up pages, headers, and footers": "페이지, 머리글, 바닥글 설정하기",
  "Fill in an official form": "공공서식 작성하기",
  "Find text and check spelling": "텍스트 찾고 맞춤법 검사하기",
  "Paste from other apps": "다른 앱에서 붙여넣기",

  // Slides
  "Build a deck": "프레젠테이션 만들기",
  "Add content": "콘텐츠 추가하기",
  "Style and arrange objects": "개체 스타일 지정하고 배치하기",
  "Change themes and layouts": "테마와 레이아웃 바꾸기",
  "Add animations and transitions": "애니메이션과 전환 효과 추가하기",
  "Present a deck": "프레젠테이션 발표하기",

  // Notes
  "Write and format a note": "노트 작성하고 서식 지정하기",
  "Markdown reference": "Markdown 참조",

  // Board
  "Run a retro on a board": "보드에서 회고 진행하기",
  "Add stickies, shapes, and connectors": "스티커 메모, 도형, 연결선 추가하기",
  "Draw on a board": "보드에 그리기",
  "Group ideas with sections": "섹션으로 아이디어 묶기",
  "Facilitate a session": "세션 진행하기",
  "Export and import a board": "보드 내보내고 가져오기",

  // Forms
  "Run a workshop sign-up form": "워크숍 신청 설문 운영하기",
  "Build a form": "설문 만들기",
  "Add sections and branches": "섹션과 분기 추가하기",
  "Ask for a date and time": "날짜와 시간 묻기",
  "Change how a form looks": "설문 모양 바꾸기",
  "Publish a form and collect responses": "설문 게시하고 응답 모으기",
  "Review responses": "응답 검토하기",

  // Files
  "Upload files": "파일 업로드하기",
  "Read and comment on PDFs": "PDF 읽고 댓글 달기",
  "View images": "이미지 보기",
  "Import and export files": "파일 가져오고 내보내기",

  // Work with AI
  "Connect an AI agent": "AI 에이전트 연결하기",
  "Recipes for AI agents": "AI 에이전트 활용 예시",
  "Review what an agent changed": "에이전트의 변경 사항 검토하기",
  "Permissions and safety": "권한과 안전",
  "Limits and known gaps": "제한 사항과 미지원 기능",
  "Claude Code plugin": "Claude Code 플러그인",
  "Use the MCP server": "MCP 서버 사용하기",
  "Put a bot to work": "봇 활용하기",

  // Build
  "Install and sign in": "설치하고 로그인하기",
  "Documents and notes": "문서와 노트",
  "Slides and boards": "프레젠테이션과 보드",
  "Files and images": "파일과 이미지",
  "Automation and agents": "자동화와 에이전트",
  "Make your first API call": "첫 API 호출하기",
  "Documents and folders": "문서와 폴더",
  "Document content": "문서 콘텐츠",
  Webhooks: "웹훅",

  // Self-host
  "Install with Docker Compose": "Docker Compose로 설치하기",
  "Install on Kubernetes": "Kubernetes에 설치하기",
  "Deploy on Kubernetes": "Kubernetes에 설치하기",
  "Local development": "로컬 개발",
  "Deploy to production": "프로덕션에 배포하기",
  Configuration: "구성",
  "Sign-in providers": "로그인 제공업체",
  "Optional features": "선택 기능",
  "Self-host the MCP connector": "MCP 커넥터 직접 호스팅하기",

  // Titles of section landing pages, whose sidebar label is "Overview"
  Wafflebase: "Wafflebase",
  "Work with AI agents": "AI 에이전트와 함께 작업하기",
  Developers: "개발자",
  "Self-hosting": "직접 호스팅",
};

/** The Korean label for an English one; a leading "1. " step number is kept. */
export function koLabel(text) {
  const [, step, label] = /^(\d+\. )?(.*)$/s.exec(text);
  if (!Object.hasOwn(KO_LABELS, label)) {
    throw new Error(`[ko] no Korean label for "${label}": add it to .vitepress/ko.mjs`);
  }
  return `${step ?? ""}${KO_LABELS[label]}`;
}

/** `/sheets/` -> `/ko/sheets/`; external links are left alone. */
export function koLink(link) {
  return link.startsWith("/") ? `/ko${link}` : link;
}

function localizeItem(item) {
  const out = { ...item, text: koLabel(item.text) };
  if (item.link) out.link = koLink(item.link);
  if (item.activeMatch) out.activeMatch = item.activeMatch.replace(/^\^\//, "^/ko/");
  if (item.items) out.items = item.items.map(localizeItem);
  return out;
}

export function localizeNav(nav) {
  return nav.map(localizeItem);
}

/** Localize the `{ "/prefix/": [...] }` sidebar form, keys included. */
export function localizeSidebar(sidebar) {
  return Object.fromEntries(
    Object.entries(sidebar).map(([key, items]) => [koLink(key), items.map(localizeItem)]),
  );
}

/** Theme strings VitePress renders itself. */
export const KO_THEME = {
  outline: { label: "이 페이지의 내용" },
  docFooter: { prev: "이전", next: "다음" },
  darkModeSwitchLabel: "모양",
  lightModeSwitchTitle: "밝은 테마로 전환",
  darkModeSwitchTitle: "어두운 테마로 전환",
  sidebarMenuLabel: "메뉴",
  returnToTopLabel: "맨 위로",
  langMenuLabel: "언어 변경",
  skipToContentLabel: "본문으로 건너뛰기",
  notFound: {
    title: "페이지를 찾을 수 없습니다",
    quote: "주소가 바뀌었거나 삭제된 페이지입니다. 검색하거나 문서 홈에서 다시 찾아보세요.",
    linkLabel: "문서 홈으로 이동",
    linkText: "문서 홈으로",
  },
};

/** Strings of the local search box. */
export const KO_SEARCH = {
  button: { buttonText: "검색", buttonAriaLabel: "문서 검색" },
  modal: {
    displayDetails: "자세한 목록 표시",
    resetButtonTitle: "검색어 지우기",
    backButtonTitle: "검색 닫기",
    noResultsText: "검색 결과가 없습니다:",
    footer: {
      selectText: "선택",
      selectKeyAriaLabel: "Enter",
      navigateText: "이동",
      navigateUpKeyAriaLabel: "위쪽 화살표",
      navigateDownKeyAriaLabel: "아래쪽 화살표",
      closeText: "닫기",
      closeKeyAriaLabel: "Escape",
    },
  },
};
