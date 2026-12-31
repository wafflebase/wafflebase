---
title: AI 에이전트 연결하기
description: Claude, ChatGPT, Claude Code 또는 다른 MCP 클라이언트에 Wafflebase를 추가하고, 워크스페이스 하나의 액세스를 승인하고, 나중에 연결을 해제합니다.
type: how-to
audience: agent
---

<script setup>
import ClientTabs from "../../.vitepress/theme/components/ClientTabs.vue";
</script>

# AI 에이전트 연결하기

Claude, ChatGPT, Claude Code 또는 다른 AI 에이전트에 Wafflebase를 추가해 워크스페이스에서 작업하게 합니다.

모든 에이전트는 Wafflebase 서버 URL에 연결하고, 로그인과 액세스 승인을 요청합니다. 사용할 URL은 워크스페이스가 있는 곳에 따라 다릅니다.

| 워크스페이스 위치 | 서버 URL |
|---|---|
| wafflebase.io | `https://api.wafflebase.io/mcp` |
| 팀에서 직접 운영하는 서버 | API 주소 뒤에 `/mcp`를 붙인 주소. 예: `https://api.example.com/mcp` |

아래 단계에서는 wafflebase.io의 URL을 사용합니다. 직접 호스팅하는 서버라면 그 자리에 해당 서버의 URL을 넣으세요. 서버 운영자는 [커넥터 직접 호스팅하기](/ko/developers/mcp#self-host-the-connector)를 따라 설정합니다.

::: info 시작하기 전에
- Wafflebase 계정과 워크스페이스가 필요합니다.
- 연결 하나로 워크스페이스 하나에 접근합니다. 에이전트가 다른 워크스페이스도 쓰게 하려면 다시 연결하세요.
:::

<ClientTabs :tabs="[
  { id: 'claude', label: 'Claude' },
  { id: 'chatgpt', label: 'ChatGPT' },
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'other', label: '다른 MCP 클라이언트' },
]">
<template #claude>

## Claude 연결하기 {#connect-claude}

Wafflebase는 Claude 커넥터 디렉터리에 등록되어 있습니다.

1. Claude에서 **Settings > Connectors**를 여세요.
2. **Browse connectors**를 클릭하고 `Wafflebase`를 검색하세요.
3. **Wafflebase**를 선택하고 **Connect**를 클릭하세요.
4. 요청이 나오면 Wafflebase에 로그인하고 [액세스를 승인](#approve-access)하세요.

Claude의 도구 메뉴에 Wafflebase 도구가 나타납니다. [Wafflebase 등록 페이지](https://claude.ai/directory/wafflebase)를 바로 열어도 됩니다. 메뉴 이름은 요금제에 따라 다를 수 있습니다.

### 커스텀 커넥터로 추가하기 {#add-a-custom-connector-instead}

직접 호스팅하는 서버를 쓰거나 디렉터리를 이용할 수 없을 때는 이 방법을 사용하세요.

1. Claude에서 **Settings > Connectors**를 열고 **Add custom connector**를 클릭하세요.
2. `Wafflebase` 같은 이름과 서버 URL을 입력하세요.
3. **Add**를 클릭한 다음 **Connect**를 클릭하세요.
4. 요청이 나오면 Wafflebase에 로그인하고 [액세스를 승인](#approve-access)하세요.

</template>
<template #chatgpt>

## ChatGPT 연결하기 {#connect-chatgpt}

ChatGPT 디렉터리의 Wafflebase 등록은 심사 중입니다. 등록이 끝날 때까지는 Wafflebase를 커스텀 MCP 서버로 추가하세요.

1. [chatgpt.com/plugins](https://chatgpt.com/plugins)로 이동하세요.
2. 오른쪽 위의 **Add**를 클릭한 다음 **Add custom MCP server**를 클릭하세요.
3. `Wafflebase` 같은 이름과 서버 URL을 입력하세요. 인증 방식은 OAuth를 그대로 사용하세요.
4. 커스텀 서버 관련 안내에 동의한 다음 **Create as a plugin**을 클릭하세요.
5. 요청이 나오면 Wafflebase에 로그인하고 [액세스를 승인](#approve-access)하세요.

채팅에서 사용하려면 `@Wafflebase`처럼 `@` 뒤에 앞에서 정한 이름을 입력하세요. 메뉴 이름은 ChatGPT 요금제와 버전에 따라 다를 수 있습니다.

</template>
<template #claude-code>

## Claude Code 연결하기 {#connect-claude-code}

1. 터미널에서 서버를 추가하세요.

   ```bash
   claude mcp add --transport http wafflebase https://api.wafflebase.io/mcp
   ```

2. Claude Code에서 `/mcp`를 실행하고 `wafflebase`를 고른 다음 **Authenticate**를 선택하세요.
3. 브라우저 창이 열리면 요청에 따라 Wafflebase에 로그인하고 [액세스를 승인](#approve-access)하세요.

직접 호스팅하는 서버라면 명령에 해당 서버의 URL을 넣으세요. 이후 새로 시작하는 모든 Claude Code 세션에서 도구를 쓸 수 있습니다.

Claude Code가 컴퓨터에 설치된 `wafflebase` CLI로 작업하게 하려면 대신 [Claude Code 플러그인](/ko/developers/claude-code-plugin)을 설치하세요.

</template>
<template #other>

## 다른 MCP 클라이언트 연결하기 {#connect-another-mcp-client}

Streamable HTTP로 원격 MCP 서버를 지원하는 클라이언트라면 모두 연결할 수 있습니다. Cursor, VS Code를 비롯해 원격 MCP 서버 URL을 받고 OAuth로 로그인하는 편집기가 여기에 해당합니다.

1. 클라이언트에서 서버 URL로 원격 MCP 서버를 추가하세요. JSON 파일로 설정하는 클라이언트에는 대개 다음과 같은 항목을 넣습니다. 이 예시는 Claude Code의 `.mcp.json` 형식이며, 필드 이름은 클라이언트마다 다릅니다.

   ```json
   {
     "mcpServers": {
       "wafflebase": {
         "type": "http",
         "url": "https://api.wafflebase.io/mcp"
       }
     }
   }
   ```

2. 클라이언트가 요청하면 Wafflebase에 로그인하고 [액세스를 승인](#approve-access)하세요.

OAuth로 로그인할 수 없는 클라이언트는 워크스페이스 API 키로 연결하세요. [API 키로 연결하기](/ko/developers/mcp#connect-with-an-api-key)를 참고하세요.

</template>
</ClientTabs>

## 액세스 승인하기 {#approve-access}

새로 연결할 때마다 Wafflebase 동의 페이지가 열립니다. 이미 로그인한 상태에서도 마찬가지입니다.

1. 앱의 이름, 웹사이트, 승인한 뒤 돌아갈 호스트를 확인하세요. 앱이 사용자의 컴퓨터에서 실행된다는 경고가 나오면, 방금 직접 연결을 시작한 경우에만 승인하세요.
2. **워크스페이스**에서 에이전트가 볼 수 있는 워크스페이스 하나를 고르세요.
3. **액세스**에서 **읽기 전용**을 유지하거나 **읽기 및 쓰기**를 선택하세요. **읽기 및 쓰기**는 앱이 요청할 때만 나타납니다.
4. **승인**을 클릭하세요. 거절하려면 **거부**를 클릭하세요.

이제 에이전트는 해당 워크스페이스에서만, 사용자의 자격과 역할로 작동합니다. 읽기 전용 에이전트는 검색하고 읽을 수 있습니다. 무언가를 바꾸려고 하면 **읽기 및 쓰기**를 승인하거나 다시 연결하라고 요청합니다.

## 에이전트 연결 해제하기 {#disconnect-an-agent}

1. 사이드바 아래쪽의 계정 메뉴를 열고 **계정 설정**을 선택하세요.
2. **연결된 앱**을 클릭하세요.
3. 앱을 찾아 **연결 해제**를 클릭하세요.

앱은 즉시 액세스를 잃습니다. 목록에는 앱마다 워크스페이스, 액세스, 연결한 시점, 마지막으로 사용한 시점이 표시됩니다. 에이전트의 워크스페이스나 액세스를 바꾸려면 연결을 해제하고 다시 연결하세요.

## 관련 문서 {#related}

- [AI 에이전트 활용 예시](/ko/agents/recipes): 첫 요청으로 써 볼 만한 프롬프트를 살펴봅니다
- [권한과 안전](/ko/agents/security): 연결된 에이전트가 접근할 수 있는 범위를 알아봅니다
- [MCP 서버 사용하기](/ko/developers/mcp): API 키, 도구 목록, 직접 호스팅하는 방법을 알아봅니다
