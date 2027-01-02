# 데스크톱 앱 사용하기

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

Mac에 Wafflebase 데스크톱 앱을 설치하고, 로그인하고, 팀 서버에 연결하고, 최신 상태로 유지합니다.

앱은 브라우저에서 쓰는 Wafflebase를 별도의 창에서 엽니다. 계정, 문서, 공유 링크는 양쪽이 같습니다.

::: info 시작하기 전에
- macOS(Apple silicon 및 Intel)에서 사용할 수 있습니다. Windows와 Linux 버전은 나중에 나올 예정입니다. iPhone이나 iPad에서는 [App Store 앱](https://wafflebase.io/docs/ko/start/ios.md)을 사용하세요.
- GitHub나 Apple로 로그인하세요. 데스크톱 앱에서는 아직 Google로 로그인할 수 없습니다.
- 문서를 열려면 서버에 연결되어 있어야 합니다. 오프라인에서는 편집할 수 없습니다.
:::

::: tip 다운로드할 때 Not Found가 표시되나요?
다운로드 링크는 최신 Wafflebase 릴리스를 가리킵니다. **Not Found**가 표시되면 그 릴리스에 앱이 아직 없거나, 게시된 지 30분이 지나지 않아 빌드 중인 상태입니다. 나중에 다시 시도하거나 [릴리스 페이지](https://github.com/wafflebase/wafflebase/releases)를 확인하세요.
:::

## Mac에 설치하기 {#install-on-a-mac}

1. [Wafflebase_universal.dmg](https://github.com/wafflebase/wafflebase/releases/latest/download/Wafflebase_universal.dmg)를 다운로드하세요.
2. 다운로드한 파일을 여세요.
3. **Wafflebase**를 **Applications**(응용 프로그램) 폴더로 드래그하세요.
4. **Applications**나 Launchpad에서 **Wafflebase**를 여세요.

Mac 앱은 Apple의 서명과 공증을 받았습니다. 앱을 처음 열면 인터넷에서 다운로드한 앱이며 Apple이 악성 소프트웨어를 검사했으나 발견하지 못했다는 macOS 안내가 나타납니다. **열기**를 클릭하세요. macOS는 한 번만 묻습니다.

## 로그인하기 {#sign-in}

앱을 처음 열면 공식 서버인 [wafflebase.io](https://wafflebase.io)의 로그인 페이지가 나타납니다. 팀에서 운영하는 서버를 사용하려면 먼저 [서버에 연결](#connect-to-your-team-s-server)하세요.

1. **GitHub로 계속하기**를 클릭하세요. 서버에서 지원하면 **Apple로 계속하기**를 클릭해도 됩니다.
2. 웹 브라우저에 **Continue signing in to the Wafflebase desktop app?** 페이지가 열립니다. **Continue**를 클릭하세요.
3. GitHub나 Apple 페이지에서 승인을 요청하면 승인하세요.
4. 브라우저 탭에 **Return to Wafflebase**가 표시되면 앱으로 돌아가세요.

앱이 앞으로 나오면서 문서가 열립니다. 브라우저 탭은 더 이상 필요하지 않으며, 다음에 앱을 열 때도 로그인이 유지됩니다.

로그인을 브라우저에서 하므로 저장된 비밀번호와 패스키를 사용할 수 있습니다. 앱에 다른 메시지가 표시되면 [문제 해결](https://wafflebase.io/docs/ko/start/troubleshooting.md#this-server-is-too-old-for-desktop-sign-in)을 참고하세요.

## 팀 서버에 연결하기 {#connect-to-your-team-s-server}

팀에서 Wafflebase를 직접 운영한다면 앱을 그 서버에 연결하세요. 앱은 한 번에 서버 하나에만 연결됩니다.

1. **Wafflebase** 메뉴에서 **Change server…** 항목을 여세요.
2. **Server address**에 웹 브라우저에서 Wafflebase를 열 때 쓰는 주소를 입력하세요. 예: `https://wafflebase.example.com`
3. **Connect**를 클릭하세요.

앱이 그 서버의 로그인 페이지를 열고, 다음에 앱을 시작할 때도 이 서버를 기억합니다. 주소는 `https://`로 시작해야 합니다. `http://`는 `localhost`에서만 사용할 수 있습니다.

공식 서버로 돌아가려면 **Change server…** 항목을 다시 열고 **Use wafflebase.io**를 클릭하세요.

## 앱에서 작업하기 {#work-in-the-app}

- **링크:** 다른 웹사이트와 이 도움말로 가는 링크는 웹 브라우저에서 열립니다. Wafflebase 안의 링크는 앱에서 열립니다.
- **설정:** **Wafflebase** 메뉴에서 **Settings…** 항목을 선택하거나 Mac에서 `⌘+,`를 누르면 현재 창에 설정 페이지가 열립니다. 아직 서버를 고르지 않았다면 **Change server…** 화면이 대신 열립니다.
- **탭과 창:** 브라우저에서 새 탭으로 열리는 링크는 같은 앱 창의 새 탭에서 열립니다. 탭을 더 열려면 **File > New Tab**(`⌘+T`)을, 별도의 창을 열려면 **File > New Window**(`⌘+N`)를 선택하세요. 문서를 새 탭에서 열려면 문서 목록에서 문서 옆의 **⋯** 버튼을 클릭하고 **새 창에서 열기**를 선택하세요. 탭 제목은 그 안에 열린 문서의 이름입니다. **Window** 메뉴에는 macOS의 일반 탭 명령인 **Show Tab Bar**, **Show All Tabs**, **Merge All Windows**, **Move Tab to New Window**가 있습니다. 탭을 탭 막대 밖으로 드래그해 창으로 만들 수도 있습니다. **Window > Bring All to Front**를 선택하면 앱의 모든 창이 앞으로 나옵니다.
- **뒤로 및 앞으로:** 창에는 주소창이나 브라우저 도구 모음이 없습니다. 페이지 왼쪽 위의 뒤로 및 앞으로 화살표를 사용하거나, 트랙패드에서 두 손가락으로 왼쪽이나 오른쪽으로 쓸어 넘기거나, 마우스의 뒤로 및 앞으로 버튼을 누르세요. 이동할 곳이 없으면 화살표가 흐리게 표시되고, 창이 휴대폰만큼 좁으면 보이지 않습니다. 최근 편집 내용이 아직 저장되지 않았다면 화살표와 마우스 버튼은 나가기 전에 확인을 요청합니다. **View > Back**과 **View > Forward**도 사용할 수 있습니다.
- **새로고침:** **View > Reload**를 선택하세요.
- **페이지 공유:** 현재 페이지의 주소를 복사하려면 **File > Copy Link**를, 웹 브라우저에서 열려면 **File > Open in Browser**를 선택하세요. 둘 다 로그인 페이지를 포함해 Wafflebase 서버의 모든 페이지에서 작동하지만, **Change server…** 화면이나 **Can't reach** 화면 같은 앱 자체 페이지에서는 작동하지 않습니다.
- **확대/축소:** 헤더와 도구 모음을 포함해 창 전체를 크게 하거나 작게 하려면 **View > Zoom In**(`⌘+Option+=`), **Zoom Out**(`⌘+Option+-`), **Actual Size**를 선택하세요. 확대/축소 비율은 창마다 따로 적용되며 창을 닫을 때까지 유지됩니다. 열려 있는 문서만 확대/축소하려면 `⌘+=`, `⌘+-`, `⌘+0`을 누르세요.
- **파일 드래그:** 브라우저 탭에서처럼 Finder의 파일을 앱으로 드래그하세요. 채팅에 첨부하거나 스프레드시트와 문서에 넣을 수 있습니다.
- **도움말:** **Help > Wafflebase Help**를 선택하면 이 도움말이 웹 브라우저에서 열립니다.
- **다운로드:** 내보내거나 다운로드한 파일은 **다운로드** 폴더에 바로 저장됩니다. 이름이 같은 파일이 있으면 기존 파일을 바꾸지 않고 `budget (1).xlsx`처럼 번호를 붙입니다.

뒤로, 앞으로, 새로고침, **Actual Size**에는 앱 단축키가 없습니다. 편집기에서 이미 그 키를 씁니다. 편집기 단축키는 브라우저와 똑같이 작동합니다. 단, `⌘+,`는 설정을 열므로 문서에서 아래 첨자를 적용하려면 `Ctrl+⌘+-`를 누르세요. 편집기별 단축키는 [스프레드시트](https://wafflebase.io/docs/ko/sheets/keyboard-shortcuts.md), [문서](https://wafflebase.io/docs/ko/docs-editor/keyboard-shortcuts.md), [프레젠테이션](https://wafflebase.io/docs/ko/slides/keyboard-shortcuts.md), [노트](https://wafflebase.io/docs/ko/notes/keyboard-shortcuts.md), [보드](https://wafflebase.io/docs/ko/board/keyboard-shortcuts.md), [설문](https://wafflebase.io/docs/ko/forms/keyboard-shortcuts.md)을 참고하세요.

## 창 닫고 종료하기 {#close-windows-and-quit}

- 마지막 창을 닫아도 앱은 종료되지 않고 Dock에서 계속 실행됩니다. 창을 다시 열려면 Dock 아이콘을 클릭하세요.
- 종료하려면 **Wafflebase** 메뉴에서 **Quit Wafflebase**를 선택하거나 `⌘+Q`를 누르세요.
- 최근 편집 내용이 아직 서버에 저장되지 않았다면 창을 닫거나 종료하기 전에 앱이 확인을 요청합니다. **저장 중…** 표시가 사라질 때까지 기다리거나, 편집 내용을 버리고 그대로 닫으세요.
- 앱을 다시 열면 이전에 열려 있던 창과 탭이 다시 열립니다.
- 숨기거나 최소화하거나 다른 창에 가려진 창도 공동 작업자의 변경 사항을 계속 받으므로, 돌아오면 최신 상태입니다. macOS 14 Sonoma 이상이 필요합니다.

## 앱을 최신 상태로 유지하기 {#keep-the-app-up-to-date}

앱은 시작할 때와 하루에 한 번 새 버전을 확인합니다. 업데이트를 백그라운드에서 다운로드하고 종료할 때 설치하므로, 다음에 실행하면 새 버전이 열립니다.

내 계정으로 앱을 변경할 수 없는 Mac(예: 관리자가 모든 사용자를 위해 **Applications**에 설치한 경우)에서는 종료할 때 업데이트를 설치하지 못합니다. 이때는 **Check for Updates…** 항목을 열어 **Restart Now**를 클릭하고, macOS가 요청하면 관리자 비밀번호를 입력하세요.

지금 확인하려면:

1. **Change server…** 옆에 있는 **Check for Updates…** 메뉴 항목을 여세요.
2. 업데이트가 있으면 **Restart Now**를 클릭해 바로 설치하거나, **Later**를 클릭해 종료할 때 설치하세요.

이미 최신 버전이면 **You're up to date**가 표시됩니다.

편집기와 기능은 앱이 아니라 서버에서 제공합니다. 서버를 업그레이드하면 앱을 업데이트하지 않아도 새 기능을 쓸 수 있습니다.

## 오프라인에서 앱 사용하기 {#use-the-app-offline}

앱이 서버에 연결하지 못하면 **Can't reach**와 서버 주소, 예상 원인이 표시됩니다. 앱은 자동으로 다시 시도하며, 서버가 응답하면 바로 엽니다. 지금 확인하려면 **Try again**을, 다른 서버를 고르려면 **Change server…** 버튼을 클릭하세요. 계속 실패하면 [데스크톱 앱에 **Can't reach**가 표시됨](https://wafflebase.io/docs/ko/start/troubleshooting.md#can-t-reach-appears-in-the-desktop-app)을 참고하세요.

온라인에서 앱을 한 번 사용한 뒤에는 연결 없이도 앱을 시작할 수 있습니다. 이때는 **오프라인 상태입니다**가 표시됩니다. 문서는 서버에 저장되어 있으므로 연결이 복구되면 다시 열립니다.

문서를 열어 둔 상태에서 연결이 끊기면 앱은 브라우저 탭과 똑같이 작동합니다. **저장 중…**, **다시 연결 중…**, **저장 안 됨** 표시의 의미는 [함께 편집하기](https://wafflebase.io/docs/ko/collaborate/edit-together.md)를 참고하세요.

## 서버 설정하기 {#set-up-your-server}

Wafflebase를 직접 운영하는 팀 관리자는 다음을 확인하세요.

- 최근 버전의 Wafflebase를 실행하세요. 오래된 서버에는 데스크톱 앱에서 로그인할 수 없으며, 앱에 그 안내가 표시됩니다.
- CLI 로그인과 마찬가지로 `https://`로 로그인을 제공하세요. [데스크톱 앱 로그인 허용하기](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#allow-desktop-app-sign-in)를 참고하세요.
- 팀원에게 별칭 주소가 아니라 로그인 후 서버가 리디렉션하는 주소(`FRONTEND_URL`)를 입력하라고 안내하세요. 별칭을 쓰면 로그인이 앱이 아닌 브라우저에서 끝납니다.

## 알려진 제한 사항 {#known-limitations}

- Windows와 Linux 버전은 나중에 나올 예정입니다. iPhone과 iPad에는 별도의 [App Store 앱](https://wafflebase.io/docs/ko/start/ios.md)이 있습니다.
- Mac App Store 버전은 없습니다. 위의 다운로드 링크로 앱을 설치하세요.
- 앱에서는 아직 Google로 로그인할 수 없습니다. GitHub나 Apple을 사용하거나, 웹 브라우저에서 Google을 사용하세요.
- 오프라인에서는 편집할 수 없습니다. 앱이 서버에 연결되어 있을 때만 문서가 열립니다.
- 앱은 한 번에 서버 하나에만 연결됩니다.
- 이메일이나 채팅 같은 다른 앱에서 클릭한 Wafflebase 링크는 데스크톱 앱이 아니라 브라우저에서 열립니다.

## 관련 문서 {#related}

- [처음 시작하기](https://wafflebase.io/docs/ko/start/getting-started.md): 첫 스프레드시트를 만들고 공유합니다
- [iPhone 및 iPad 앱 사용하기](https://wafflebase.io/docs/ko/start/ios.md): App Store에서 Wafflebase를 설치합니다
- [휴대폰에서 Wafflebase 사용하기](https://wafflebase.io/docs/ko/start/phone.md): 작은 화면에서 할 수 있는 작업을 확인합니다
- [문제 해결](https://wafflebase.io/docs/ko/start/troubleshooting.md): 앱의 로그인 및 연결 문제를 해결합니다
- [로그인 제공업체](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md): 직접 운영하는 서버에 로그인을 설정합니다
