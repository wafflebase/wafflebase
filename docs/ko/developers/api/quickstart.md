# 첫 API 호출하기

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

이 튜토리얼에서는 API 키를 만들고, `curl`로 문서 목록을 조회한 다음 새 스프레드시트에 작은 매출 표를 씁니다. 약 10분이 걸립니다.

::: info 시작하기 전에
- Wafflebase 워크스페이스의 멤버여야 합니다.
- 터미널에 `curl`과 [`jq`](https://jqlang.org/)가 있어야 합니다.
- 직접 호스팅하는 서버에서는 `https://api.wafflebase.io`를 해당 서버의 API 오리진으로 바꾸세요.
:::

## 1. API 키 만들기 {#_1-create-an-api-key}

1. 브라우저에서 워크스페이스를 열고 사이드바에서 **설정**을 클릭하세요.
2. **API 키** 섹션에서 **API 키 만들기**를 클릭하세요.
3. `Quickstart` 같은 이름을 입력하고 **만들기**를 클릭하세요.
4. **API 키를 만들었습니다** 대화 상자에서 복사 아이콘(**API 키 복사**)을 클릭한 다음 **완료**를 클릭하세요.

키는 `wfb_`로 시작하며 한 번만 표시됩니다. 잃어버렸다면 그 키를 폐기하고 새로 만드세요.

![새 wfb_ 키와 복사 버튼이 있는 API 키 생성 완료 대화 상자](https://wafflebase.io/docs/images/developers/api-quickstart-key-created.png)

### 휴대폰에서 {#on-a-phone}

**설정** 위쪽의 탭을 옆으로 밀고 **API 키**를 탭하세요. **API 키 만들기**는 컴퓨터에서처럼 제목 옆에 있습니다.

![API 키 탭을 선택해 목록에 Quickstart 키가 보이는 휴대폰의 설정 페이지](https://wafflebase.io/docs/images/developers/api-quickstart-key-created-mobile.png)

## 2. 셸 설정하기 {#_2-set-up-your-shell}

1. 워크스페이스 슬러그를 확인하세요. 주소 표시줄의 `/w/` 뒤에 나오는 부분으로, 예를 들어 `/w/acme/settings`에서는 `acme`입니다.
2. 터미널에서 변수 세 개를 설정하세요.

   ```bash
   export WFB_API=https://api.wafflebase.io/api/v1
   export WFB_KEY=wfb_paste_your_key_here
   export WS=acme
   ```

아래의 모든 명령에서 이 변수를 사용합니다.

## 3. 문서 목록 조회하기 {#_3-list-your-documents}

1. 다음 명령을 실행하세요.

   ```bash
   curl -s -H "Authorization: Bearer $WFB_KEY" \
     "$WFB_API/workspaces/$WS/documents" | jq '.[] | {id, title, type}'
   ```

워크스페이스의 문서마다 객체가 하나씩 출력됩니다. 워크스페이스가 비어 있으면 아무것도 출력되지 않습니다.

`401`이 반환되면 `WFB_KEY`에 키 전체가 들어 있는지 확인하세요. `403 API key is not scoped to this workspace`가 반환되면 `WS`와 다른 워크스페이스에서 만든 키입니다.

## 4. 스프레드시트를 만들고 셀 쓰기 {#_4-create-a-sheet-and-write-cells}

1. 스프레드시트를 만들고 ID를 저장하세요.

   ```bash
   DOC=$(curl -s -X POST \
     -H "Authorization: Bearer $WFB_KEY" \
     -H "Content-Type: application/json" \
     -d '{"title": "Q1 Sales"}' \
     "$WFB_API/workspaces/$WS/documents" | jq -r .id)
   echo $DOC
   ```

2. 요청 한 번으로 머리글 행, 데이터 세 행, 합계를 쓰세요.

   ```bash
   curl -s -X PATCH \
     -H "Authorization: Bearer $WFB_KEY" \
     -H "Content-Type: application/json" \
     -d '{
       "cells": {
         "A1": {"value": "Rep", "style": {"b": true}},
         "B1": {"value": "Revenue", "style": {"b": true}},
         "A2": "Alice", "B2": "12500",
         "A3": "Bob",   "B3": "9800",
         "A4": "Carol", "B4": "14200",
         "A5": {"value": "Total", "style": {"b": true}},
         "B5": "=SUM(B2:B4)"
       }
     }' \
     "$WFB_API/workspaces/$WS/documents/$DOC/tabs/tab-1/cells"
   ```

응답은 `{"updated":10}`입니다. 새 스프레드시트에 처음 쓰면 ID가 `tab-1`인 탭 하나가 생깁니다. 일반 문자열은 값으로, `=`로 시작하는 문자열은 수식으로 저장합니다.

## 5. 셀 다시 읽기 {#_5-read-the-cells-back}

1. 스프레드시트의 탭 목록을 조회하세요.

   ```bash
   curl -s -H "Authorization: Bearer $WFB_KEY" \
     "$WFB_API/workspaces/$WS/documents/$DOC/tabs"
   ```

   `[{"id":"tab-1","name":"Sheet1","type":"sheet"}]`가 출력됩니다.

2. 앞에서 쓴 범위를 읽으세요.

   ```bash
   curl -s -H "Authorization: Bearer $WFB_KEY" \
     "$WFB_API/workspaces/$WS/documents/$DOC/tabs/tab-1/cells?range=A1:B5" \
     | jq '.[] | {ref, value, formula}'
   ```

   셀마다 `ref`, `value`, `formula`, `style`이 반환됩니다. API는 수식을 저장만 하고 계산하지 않으므로 `B5`는 `formula`가 `=SUM(B2:B4)`이고 `value`는 비어 있습니다.

3. 브라우저에서 워크스페이스를 열고 **Q1 Sales**를 여세요.

스프레드시트에 굵은 머리글 행과 **Total** 행이 있는 표가 나타납니다. 스프레드시트를 열어도 API로 쓴 수식은 다시 계산되지 않으므로, `B2`처럼 합계에 들어가는 셀을 편집하기 전까지 **Total** 셀은 비어 있습니다. 셀을 편집하면 `36500`이 표시됩니다.

![API로 작성한, 굵은 머리글 행과 Total 행이 있는 Q1 Sales 스프레드시트](https://wafflebase.io/docs/images/developers/api-quickstart-sheet.png)

## 배운 내용 {#what-you-learned}

- API 키는 워크스페이스 하나에서 키를 만든 사람으로 동작합니다.
- `PATCH .../cells`는 값, 수식, 스타일을 포함해 여러 셀을 한 번에 씁니다.
- API는 수식을 저장하고, 결과는 편집기가 계산합니다.

## 다음 단계 {#next-steps}

- [스프레드시트](https://wafflebase.io/docs/ko/developers/api/sheets.md): 셀, 탭, 행의 모든 엔드포인트를 확인합니다.
- [REST API 개요](https://wafflebase.io/docs/ko/developers/api/index.md): 권한 범위, 오류, 요청 한도를 확인합니다.
- [문서 콘텐츠](https://wafflebase.io/docs/ko/developers/api/content.md): 문서, 노트, 프레젠테이션을 작성합니다.
- [CLI 사용하기](https://wafflebase.io/docs/ko/developers/cli/sheets.md#import-and-export-csv-or-json): 명령 하나로 CSV 파일을 스프레드시트에 불러옵니다.
