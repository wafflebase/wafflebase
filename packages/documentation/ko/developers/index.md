---
title: 개발자
description: 터미널에서 Wafflebase를 스크립트로 다루고, HTTP로 호출하고, MCP로 AI 에이전트를 연결하고, Claude Code를 워크스페이스에서 활용하고, 서버를 직접 운영하세요.
type: overview
audience: developer
---

# 개발자

개발자가 Wafflebase를 연동하는 방법은 다섯 가지입니다. 아래 표는 코드가 적게 드는 방법부터 많이 드는 방법 순서입니다. 위에서부터 보면서 처음으로 맞는 방법을 고르세요.

## 연동 방식 고르기 {#choose-your-integration}

| 하려는 일 | 사용할 방법 | 시작할 곳 |
|---|---|---|
| Claude, ChatGPT, Claude Code가 문서를 대신 읽고 편집하게 하기 | MCP 서버 | [MCP 서버 사용하기](/ko/developers/mcp) |
| 터미널, CI 작업, 에이전트에서 스크립트로 문서 다루기 | CLI | [설치하고 로그인하기](/ko/developers/cli/) |
| 직접 작성한 코드에서 HTTP로 Wafflebase 호출하기 | REST API | [첫 API 호출하기](/ko/developers/api/quickstart) |
| 워크스페이스에서 무언가 바뀔 때 서명된 요청 받기 | 웹훅 | [웹훅](/ko/developers/webhooks) |
| 누군가 봇을 멘션하면 채팅에서 응답하기 | 봇 | [봇 활용하기](/ko/developers/bots) |

자체 인프라에서 Wafflebase를 운영하려면 [직접 호스팅](/ko/developers/self-hosting/)을 참고하세요.

## CLI로 시작하기 {#get-started-with-the-cli}

1. CLI를 설치하고 로그인하세요. `npm install -g @wafflebase/cli`를 실행한 다음 `wafflebase login`을 실행합니다. [설치하고 로그인하기](/ko/developers/cli/)를 참고하세요.
2. `wafflebase docs list --format table`로 문서 목록을 확인한 다음, `wafflebase docs content <doc-id> --format md`로 문서 하나를 읽으세요. [문서와 노트](/ko/developers/cli/documents)를 참고하세요.
3. 자동화하세요. API 키를 만들고 스크립트나 CI 작업에서 같은 명령을 실행합니다. [자동화와 에이전트](/ko/developers/cli/automation)를 참고하세요.

## 명령줄 사용하기 {#use-the-command-line}

| 하려는 일 | 참고 |
|---|---|
| CLI를 설치하고, 로그인하고, 워크스페이스 고르기 | [설치하고 로그인하기](/ko/developers/cli/) |
| 문서와 노트를 만들고, 복사하고, 이동하고, 읽고, 가져오고, 내보내기. 폴더, 댓글, 템플릿 관리하기 | [문서와 노트](/ko/developers/cli/documents) |
| 셀을 읽고 쓰고, CSV를 가져오고, 탭 서식 지정하기 | [스프레드시트](/ko/developers/cli/sheets) |
| 프레젠테이션을 만들고 점검하기. 보드에 스티커 메모와 섹션 추가하기 | [프레젠테이션과 보드](/ko/developers/cli/slides-and-board) |
| 설문을 만들어 게시하고, 응답 스프레드시트를 연결하고, 응답 읽기 | [설문](/ko/developers/cli/forms) |
| 모든 파일을 문서로 저장하고 이미지 업로드하기 | [파일과 이미지](/ko/developers/cli/files-and-images) |
| CI나 에이전트에서 CLI를 실행하고 오류 처리하기 | [자동화와 에이전트](/ko/developers/cli/automation) |

## AI 에이전트와 함께 작업하기 {#work-with-ai-agents}

코드 없이 Claude, ChatGPT, Claude Code를 연결해 활용하려면 [AI 에이전트와 함께 작업하기](/ko/agents/)부터 시작하세요. 아래 페이지는 개발자용 내용을 다룹니다.

| 하려는 일 | 참고 |
|---|---|
| API 키로 클라이언트를 연결하고, 모든 MCP 도구를 찾아보고, MCP 서버를 직접 호스팅하기 | [MCP 서버 사용하기](/ko/developers/mcp) |
| 플러그인을 설치하고, 문서를 찾고 게시하고, 확인을 거칠 작업 정하기 | [Claude Code 플러그인](/ko/developers/claude-code-plugin) |
| 봇을 만들고, 채팅에서 멘션하면 Claude Code 세션이 응답하게 하기 | [봇 활용하기](/ko/developers/bots) |

## REST API 호출하기 {#call-the-rest-api}

| 하려는 일 | 참고 |
|---|---|
| 기본 URL, 인증, 오류 알아보기 | [REST API 개요](/ko/developers/api/) |
| API 키로 첫 호출 하기 | [첫 API 호출하기](/ko/developers/api/quickstart) |
| 문서와 폴더 관리하기 | [문서와 폴더](/ko/developers/api/documents-and-folders) |
| 스프레드시트 읽고 쓰기 | [스프레드시트](/ko/developers/api/sheets) |
| 문서 콘텐츠를 읽고, 편집하고, 교체하기 | [문서 콘텐츠](/ko/developers/api/content) |
| 보드 요소를 추가하고 배치하기 | [보드](/ko/developers/api/board) |
| 설문을 읽고 교체하고, 게시하고, 응답 목록 가져오기 | [설문](/ko/developers/api/forms) |
| 채팅 채널 목록을 가져오고 메시지 게시하기 | [채팅](/ko/developers/api/chat) |
| 워크스페이스에서 무언가 바뀔 때 서명된 요청 받기 | [웹훅](/ko/developers/webhooks) |

## 서버 직접 호스팅하기 {#host-your-own-server}

| 하려는 일 | 참고 |
|---|---|
| 무엇을 실행하고 무엇이 필요한지 확인하기 | [직접 호스팅 개요](/ko/developers/self-hosting/) |
| 내 컴퓨터에서 전체 스택 실행하기 | [로컬 개발](/ko/developers/self-hosting/local-development) |
| 실제 도메인에 배포하기 | [프로덕션에 배포하기](/ko/developers/self-hosting/deploy) |
| 환경 변수 찾아보기 | [구성](/ko/developers/self-hosting/configuration) |
| GitHub, GitHub Enterprise, Google 로그인 설정하기 | [로그인 제공업체](/ko/developers/self-hosting/sign-in) |
| 분석, 레이크하우스 테이블, 오류 추적, 웹훅, 공개 템플릿 갤러리 켜기 | [선택 기능](/ko/developers/self-hosting/optional-features) |
| 제대로 동작하지 않는 배포 고치기 | [문제 해결](/ko/developers/self-hosting/troubleshooting) |

## 다음 단계 {#next-steps}

- [설치하고 로그인하기](/ko/developers/cli/): CLI를 쓰기 시작합니다.
- [AI 에이전트와 함께 작업하기](/ko/agents/): Claude나 ChatGPT가 워크스페이스에서 작업하게 합니다.
- [Claude Code 플러그인](/ko/developers/claude-code-plugin): Claude에게 요청해 문서 작업을 합니다.
- [첫 API 호출하기](/ko/developers/api/quickstart): 직접 작성한 코드에서 Wafflebase를 호출합니다.
- [로컬 개발](/ko/developers/self-hosting/local-development): 내 컴퓨터에서 Wafflebase를 실행합니다.
