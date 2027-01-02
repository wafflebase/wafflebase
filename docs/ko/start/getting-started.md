# 처음 시작하기

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

이 튜토리얼에서는 로그인해서 워크스페이스를 둘러보고, 스프레드시트로 연락처 목록을 만들어 링크로 공유한 뒤, 다른 사람이 실시간으로 편집하는 모습을 확인합니다. 약 10분이 걸립니다.

::: info 시작하기 전에
- GitHub, Google, Apple 계정 중 하나가 필요합니다. Google과 Apple은 서버에서 지원할 때만 표시됩니다.
- 데스크톱 브라우저를 사용하세요. 시크릿 창 같은 두 번째 브라우저 창이 공동 작업자 역할을 합니다.
:::

## 1. 로그인하기 {#_1-sign-in}

1. [wafflebase.io](https://wafflebase.io)로 이동해 **로그인**을 클릭하세요.
2. **Google로 계속하기**, **Apple로 계속하기**, **GitHub로 계속하기** 중 하나를 클릭하세요. Google과 Apple은 서버에서 지원할 때만 표시됩니다.
3. 로그인 제공업체의 페이지에서 요청을 승인하세요.

처음 로그인하면 워크스페이스가 만들어지고, 사이드바의 첫 항목인 **문서**가 열립니다.

## 2. 둘러보기 {#_2-find-your-way-around}

1. **샘플** 표시가 있는 샘플 노트 **Welcome to Wafflebase**를 여세요. 처음 해 볼 일과 각 편집기의 용도가 적혀 있습니다. 더 이상 필요 없으면 문서 목록에서 **샘플 삭제**를 클릭해 휴지통으로 옮기세요.
2. 사이드바에서 **Wafflebase를 어떤 용도로 사용하시나요?** 질문에 답하거나 **건너뛰기**를 클릭하세요. 그 자리에 **시작하기** 체크리스트가 나타나며 **문서 만들기**, **팀원 초대하기**, **템플릿 사용해 보기**가 들어 있습니다. 하나씩 해 볼 때마다 완료 표시가 됩니다.

새 워크스페이스에는 채팅이 꺼져 있습니다. 채널에서, 또는 문서를 보면서 팀과 대화하려면 [채팅 켜거나 끄기](https://wafflebase.io/docs/ko/collaborate/chat.md#turn-chat-on-or-off)를 참고하세요.

표시 언어, 테마, 글자 크기를 바꾸려면 계정 메뉴에서 **계정 설정**을 연 다음 **언어**나 **화면 스타일**을 선택하세요. Wafflebase는 영어와 한국어를 지원합니다.

## 3. 스프레드시트 만들기 {#_3-create-a-sheet}

1. 문서 목록 오른쪽 위의 **새로 만들기**를 클릭하세요.
2. **새 스프레드시트**를 선택하세요.
3. 헤더에서 제목 **새 스프레드시트**를 클릭하고 `Team contacts`를 입력한 다음 `Enter`를 누르세요.

스프레드시트가 **시트1** 탭 하나로 열립니다. 새 이름은 문서 목록에도 표시됩니다.

## 4. 데이터 입력하기 {#_4-add-your-data}

1. **A1** 셀을 클릭하세요.
2. 아래 데이터를 입력하세요. `Tab`을 누르면 오른쪽으로, `Enter`를 누르면 다음 행으로 이동합니다.

   | | A | B | C |
   |---|---|---|---|
   | 1 | Name | Email | Role |
   | 2 | Alice | alice@example.com | Engineer |
   | 3 | Bob | bob@example.com | Designer |
   | 4 | Carol | carol@example.com | Manager |

3. 이메일이 들어갈 자리가 좁아 보이면 **B** 열과 **C** 열 머리글 사이의 경계선에 포인터를 올린 다음 오른쪽으로 드래그하세요.
4. **A1**부터 **C1**까지 셀을 선택하고 도구 모음에서 **굵게**를 클릭하세요.

변경 사항은 입력하는 대로 저장됩니다. 헤더에 **저장 중…** 표시가 나타났다가 **저장됨**으로 바뀝니다.

![머리글 행이 굵게 표시되고 A~C열에 연락처 3개가 있는 Team contacts 스프레드시트](https://wafflebase.io/docs/images/start/getting-started-contact-list.png)

## 5. 스프레드시트 공유하기 {#_5-share-the-sheet}

1. 헤더 오른쪽 위의 **공유**를 클릭하세요.
2. **권한**에서 **편집자**를 선택하세요. 직접 만든 스프레드시트이므로 선택할 수 있습니다.
3. **만료**는 **제한 없음**을 그대로 사용하세요.
4. **링크 만들기**를 클릭하세요.

링크가 클립보드에 복사되고 **활성 링크** 아래에 표시됩니다. 링크가 있으면 누구나 로그인하지 않고 스프레드시트를 열 수 있습니다.

![권한이 편집자로 설정되고 활성 링크에 링크 하나가 있는 문서 공유 대화상자](https://wafflebase.io/docs/images/start/getting-started-share-dialog.png)

## 6. 함께 편집하기 {#_6-edit-together}

1. 브라우저의 시크릿 창을 열고 주소창에 링크를 붙여넣으세요.
2. 시크릿 창에서 **A5** 셀을 클릭하고 `Dave`를 입력한 다음 `Enter`를 누르세요.
3. 처음 창으로 돌아오세요.

**A5** 셀에 `Dave`가 나타납니다. 다른 창에서 선택한 셀(이제 **A6**)에는 색 테두리와 **익명** 이름표가 표시됩니다. 방문자가 로그인하지 않아 **익명**으로 나옵니다. 이름표는 몇 초 뒤 사라지며, 테두리에 포인터를 올리면 다시 나타납니다. 헤더에는 방문자의 아바타도 표시됩니다.

![A5에 Dave가 있고, A6에 공동 작업자의 색 테두리가, 헤더에 아바타가 표시된 Team contacts 스프레드시트](https://wafflebase.io/docs/images/start/getting-started-edit-together.png)

공유를 중단하려면 **공유**를 다시 열고 링크 옆의 휴지통 아이콘(**링크 취소**)을 클릭하세요.

### 휴대폰에서 {#on-a-phone}

휴대폰에서도 같은 단계로 할 수 있습니다. 셀을 편집하려면 셀을 두 번 탭하고 화면 아래쪽 입력란에 입력한 다음 체크 표시(**편집 확인**)를 탭하세요. [휴대폰에서 Wafflebase 사용하기](https://wafflebase.io/docs/ko/start/phone.md)를 참고하거나 [iPhone 및 iPad 앱](https://wafflebase.io/docs/ko/start/ios.md)을 설치하세요.

## 다음 단계 {#next-steps}

- [예산표 만들기](https://wafflebase.io/docs/ko/sheets/build-a-budget.md): 스프레드시트에 수식, 숫자 형식, 합계를 추가합니다
- [팀과 채팅하기](https://wafflebase.io/docs/ko/collaborate/chat.md): 채널을 만들고, 다이렉트 메시지를 보내고, 문서를 논의합니다
- 앱 설치하기: Mac용 [데스크톱 앱](https://wafflebase.io/docs/ko/start/desktop.md) 또는 [iPhone 및 iPad 앱](https://wafflebase.io/docs/ko/start/ios.md)
- [기본 개념](https://wafflebase.io/docs/ko/start/concepts.md): 워크스페이스, 공유 링크, 폴더가 어떻게 연결되는지 알아봅니다
- 다른 편집기 사용해 보기: [문서](https://wafflebase.io/docs/ko/docs-editor/index.md), [프레젠테이션](https://wafflebase.io/docs/ko/slides/index.md), [노트](https://wafflebase.io/docs/ko/notes/index.md), [보드](https://wafflebase.io/docs/ko/board/index.md), [설문](https://wafflebase.io/docs/ko/forms/index.md)
