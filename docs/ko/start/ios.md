# iPhone 및 iPad 앱 사용하기

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

iPhone이나 iPad에 Wafflebase 앱을 설치하고, 로그인하고, 팀 서버에 연결하고, 알림을 관리합니다.

앱은 브라우저에서 쓰는 Wafflebase를 그대로 엽니다. 계정, 문서, 공유 링크는 모든 기기에서 같습니다.

::: info 시작하기 전에
- iPhone과 iPad에서 같은 앱을 사용합니다. iOS 16.4 이상이 필요합니다.
- GitHub나 Apple로 로그인하세요. 앱에서는 Google로 로그인할 수 없습니다.
- 문서를 열려면 서버에 연결되어 있어야 합니다. 오프라인에서는 편집할 수 없습니다.
:::

## 앱 설치하기 {#install-the-app}

1. iPhone이나 iPad에서 [App Store의 Wafflebase](https://apps.apple.com/app/id6842273939)를 여세요.
2. **Get**(받기)을 탭하세요.
3. 홈 화면에서 **Wafflebase**를 여세요.

앱을 처음 열면 공식 서버인 [wafflebase.io](https://wafflebase.io)에 연결됩니다. 팀에서 운영하는 서버를 사용하려면 [팀 서버에 연결하기](#connect-to-your-team-s-server)를 참고하세요.

## 로그인하기 {#sign-in}

1. 앱에서 **GitHub로 계속하기**를 탭하세요. 서버에서 지원하면 **Apple로 계속하기**를 탭해도 됩니다.
2. Safari에 **Continue signing in to the Wafflebase app?** 페이지가 열립니다. **Continue**를 탭하세요.
3. GitHub나 Apple로 로그인하고, 승인을 요청하면 승인하세요.
4. Safari가 Wafflebase를 열지 물으면 허용하세요.

앱이 다시 앞으로 나오면서 워크스페이스가 열립니다. 다음에 앱을 열 때도 로그인이 유지됩니다.

방금 앱에서 직접 로그인을 탭한 경우에만 **Continue**를 탭하세요. 그 밖의 때에 이 페이지가 나타나면 닫으세요.

로그인이 끝나지 않으면 앱에 **Sign-in did not finish**와 이유가 표시됩니다. [문제 해결](https://wafflebase.io/docs/ko/start/troubleshooting.md#this-server-has-sign-in-from-the-wafflebase-app-turned-off)을 참고하세요.

## 팀 서버에 연결하기 {#connect-to-your-team-s-server}

팀에서 Wafflebase를 직접 운영한다면 앱을 그 서버에 연결하세요. 앱은 한 번에 서버 하나에만 연결됩니다.

**서버 변경…** 항목은 로그인한 뒤 나타나는 계정 메뉴에 있습니다. **Can't reach** 페이지와 **Sign-in did not finish** 페이지에도 영어(**Change server…**)로 표시됩니다.

1. 사이드바를 열고(iPhone에서는 화면 아래쪽의 **더보기**를 탭) 맨 아래의 계정 메뉴를 연 다음 **서버 변경…** 항목을 탭하세요.
2. **Server address**에 브라우저에서 Wafflebase를 열 때 쓰는 주소를 입력하세요. 예: `https://wafflebase.example.com`
3. **Connect**를 탭하세요.

![Server address 입력란, Connect, Use wafflebase.io가 있는 iPhone의 서버 선택 화면](https://wafflebase.io/docs/images/start/ios-change-server.png)

앱이 그 서버의 로그인 페이지를 열고, 다음에 앱을 열 때도 이 서버를 기억합니다. 주소는 `https://`로 시작해야 합니다. `http://`는 `localhost`에서만 사용할 수 있습니다.

공식 서버로 돌아가려면 **서버 변경…** 항목을 열고 **Use wafflebase.io**를 탭하세요.

서버에서 앱 로그인을 허용해야 합니다. 허용하지 않으면 앱에 그 안내가 표시됩니다. 서버 관리자에게 [iOS 앱 로그인 허용하기](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#allow-sign-in-from-the-ios-app)를 따라 달라고 요청하세요.

## 알림 받기 {#get-notifications}

로그인하면 앱이 알림을 보내도 되는지 묻습니다. 알림을 받으려면 **Allow**(허용)를 탭하세요.

- Wafflebase의 종 아이콘에 표시되는 모든 알림을 기기에서도 받습니다. 멘션, 답글, 다이렉트 메시지 등이 모두 포함됩니다.
- 같은 다이렉트 메시지 대화에서 온 여러 메시지는 알림 하나로 묶이며, 가장 최근 메시지가 표시됩니다.
- 알림을 탭하면 해당 문서나 대화가 열립니다.

알림을 끄거나 표시 방식을 바꾸려면 iOS **설정** 앱을 열고 **알림 > Wafflebase**로 이동하세요.

로그아웃하거나 다른 서버로 바꾸면 그 기기로는 알림이 오지 않습니다.

::: info 직접 운영하는 서버의 알림
App Store 앱은 wafflebase.io의 알림만 받습니다. 직접 호스팅하는 서버에 연결하면 나머지 기능은 똑같이 작동하지만 알림은 오지 않으므로, 앱의 종 아이콘에서 확인하세요.
:::

## iPhone과 iPad에서 앱 사용하기 {#use-the-app-on-iphone-and-ipad}

레이아웃은 브라우저에서처럼 화면 너비를 따릅니다.

- **iPhone:** 휴대폰 레이아웃이 표시됩니다. 컨트롤 위치와 사용할 수 있는 제스처는 [휴대폰에서 Wafflebase 사용하기](https://wafflebase.io/docs/ko/start/phone.md)를 참고하세요.
- **iPad 및 iPhone Duo:** 모든 iPad와 펼친 iPhone Duo처럼 화면 너비가 640포인트 이상이면 사이드바와 전체 도구 모음이 있는 컴퓨터용 레이아웃이 표시됩니다.

![사이드바와 컴퓨터용 전체 레이아웃이 표시된 가로 방향 iPad의 Wafflebase](https://wafflebase.io/docs/images/start/ios-ipad-layout.png)

다른 웹사이트와 이 도움말로 가는 링크는 Safari에서 열립니다. 브라우저에서 새 탭으로 열리는 링크는 앱의 창 하나에서 그대로 열립니다.

## 계정 삭제하기 {#delete-your-account}

1. 사이드바를 열고 맨 아래의 계정 메뉴를 연 다음 **계정 설정**을 탭하세요.
2. **계정**을 탭한 다음 **계정 삭제**를 탭하세요.
3. 워크스페이스가 어떻게 되는지 확인하세요. 나만 있는 워크스페이스는 문서와 함께 삭제됩니다. 다른 워크스페이스에서는 나가게 되며, 내가 만든 콘텐츠는 그대로 남습니다.
4. 확인을 위해 이메일 주소를 입력하고 **계정 삭제**를 탭하세요.

::: danger 위험
계정을 삭제하면 되돌릴 수 없습니다.
:::

다른 멤버가 있는 워크스페이스의 유일한 소유자라면, 먼저 다른 소유자를 초대하거나 나머지 멤버를 내보내세요. 해당하는 워크스페이스는 대화상자에 표시됩니다.

## 앱을 최신 상태로 유지하기 {#keep-the-app-up-to-date}

앱은 App Store에서 업데이트됩니다. 편집기와 기능은 서버에서 제공하므로, 서버를 업그레이드하면 앱을 업데이트하지 않아도 새 기능을 쓸 수 있습니다.

## 알려진 제한 사항 {#known-limitations}

- 오프라인에서는 시작할 수 없습니다. 서버에 연결되어야 Wafflebase가 열리며, 그전까지는 **Can't reach**가 표시됩니다.
- Mac App Store 버전은 없습니다. Mac에서는 [데스크톱 앱](https://wafflebase.io/docs/ko/start/desktop.md)을 사용하세요.
- 앱은 한 번에 서버 하나에만 연결됩니다.
- 앱의 창은 하나입니다. 문서 두 개를 나란히 열 수 없습니다.
- App Store 앱은 wafflebase.io의 알림만 보냅니다.

## 관련 문서 {#related}

- [휴대폰에서 Wafflebase 사용하기](https://wafflebase.io/docs/ko/start/phone.md): 작은 화면에서 할 수 있는 작업을 확인합니다
- [데스크톱 앱 사용하기](https://wafflebase.io/docs/ko/start/desktop.md): Mac에 Wafflebase를 설치합니다
- [문제 해결](https://wafflebase.io/docs/ko/start/troubleshooting.md): 로그인 및 연결 문제를 해결합니다
- [로그인 제공업체](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md): 직접 운영하는 서버에 앱으로 로그인할 수 있게 합니다
