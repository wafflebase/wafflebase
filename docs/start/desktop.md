# Use the desktop app

> Documentation index: https://wafflebase.io/docs/llms.txt

Install the Wafflebase desktop app on a Mac, sign in, connect it to your team's server, and keep it up to date.

The app opens the same Wafflebase you use in a browser, in its own window. Your account, documents, and share links are the same in both.

::: info Before you start
- Available for macOS (Apple silicon and Intel). Windows and Linux versions are coming later. On an iPhone or iPad, use the [App Store app](https://wafflebase.io/docs/start/ios.md).
- Sign in with GitHub or Apple. Google sign-in isn't available in the desktop app yet.
- Documents need a connection to the server. You can't edit offline.
:::

::: tip Download says Not Found?
The download links point at the latest Wafflebase release. If one answers **Not Found**, that release doesn't include the app yet, or was published in the last half hour and is still being built. Try again later, or see the [releases page](https://github.com/wafflebase/wafflebase/releases).
:::

## Install on a Mac

1. Download [Wafflebase_universal.dmg](https://github.com/wafflebase/wafflebase/releases/latest/download/Wafflebase_universal.dmg).
2. Open the downloaded file.
3. Drag **Wafflebase** into the **Applications** folder.
4. Open **Wafflebase** from **Applications** or Launchpad.

The Mac app is signed and notarized by Apple. The first time you open it, macOS says it was downloaded from the Internet and that Apple checked it for malicious software and found none. Click **Open**. macOS asks only once.

## Sign in

The first time you open the app, it shows the sign-in page of the official server, [wafflebase.io](https://wafflebase.io). To use your team's own server instead, [connect to it](#connect-to-your-team-s-server) first.

1. Click **Continue with GitHub**, or **Continue with Apple** if your server offers it.
2. Your web browser opens on **Continue signing in to the Wafflebase desktop app?** Click **Continue**.
3. Approve the request on GitHub's or Apple's page, if it asks.
4. When the browser tab says **Return to Wafflebase**, switch back to the app.

The app comes to the front and opens your documents. The browser tab is no longer needed, and you stay signed in the next time you open the app.

Signing in happens in your browser so you can use its saved passwords and passkeys. If the app shows a message instead, see [Troubleshooting](https://wafflebase.io/docs/start/troubleshooting.md#this-server-is-too-old-for-desktop-sign-in).

## Connect to your team's server

If your team runs its own Wafflebase, point the app at it. The app connects to one server at a time.

1. Open the **Change server…** menu item in the **Wafflebase** menu.
2. Under **Server address**, enter the address you open Wafflebase at in a web browser, for example `https://wafflebase.example.com`.
3. Click **Connect**.

The app opens that server's sign-in page and remembers it the next time you start the app. The address must start with `https://`. Plain `http://` works only for `localhost`.

To go back to the official server, open **Change server…** again and click **Use wafflebase.io**.

## Work in the app

- **Links:** links to other websites, and to this documentation, open in your web browser. Links inside Wafflebase stay in the app.
- **Settings:** choose **Settings…** in the **Wafflebase** menu, or press `⌘+,` on a Mac, to open the Settings page in the window you're in. Before you've picked a server, it opens **Change server…** instead.
- **Tabs and windows:** a link that opens in a new tab in a browser opens as a new tab in the same app window. Choose **File > New Tab** (`⌘+T`) to open another tab, or **File > New Window** (`⌘+N`) to open a separate window. To open a document in a new tab, click **⋯** next to it in the document list and choose **Open in new window**. Each tab is titled after the document in it. The **Window** menu has the usual macOS tab commands: **Show Tab Bar**, **Show All Tabs**, **Merge All Windows**, and **Move Tab to New Window**. You can also drag a tab out of the tab bar to make it a window. **Window > Bring All to Front** brings every app window forward.
- **Back and Forward:** the window has no address bar or toolbar. Use the back and forward arrows at the top left of the page, swipe left or right with two fingers on the trackpad, or press the back and forward buttons on your mouse. The arrows are dimmed when there's nowhere to go, and hidden when the window is as narrow as a phone. If your latest edits haven't been saved yet, the arrows and mouse buttons ask before you leave. **View > Back** and **View > Forward** work too.
- **Reload:** choose **View > Reload**.
- **Share the page:** choose **File > Copy Link** to copy the address of the page you're on, or **File > Open in Browser** to open it in your web browser. Both work on any page from your Wafflebase server, including its sign-in page, but not on the app's own pages, such as **Change server…** or **Can't reach**.
- **Zoom:** choose **View > Zoom In** (`⌘+Option+=`), **Zoom Out** (`⌘+Option+-`), or **Actual Size** to make everything in the window bigger or smaller, including the header and toolbars. Each window keeps its own zoom until you close it. To zoom only the document you're in, press `⌘+=`, `⌘+-`, or `⌘+0` instead.
- **Drag in files:** drag files from Finder into the app the same way you would into a browser tab, for example to attach them in chat or drop them into a sheet or doc.
- **Help:** choose **Help > Wafflebase Help** to open this documentation in your web browser.
- **Downloads:** exported and downloaded files go straight to your **Downloads** folder. A file with the same name gets a number added, such as `budget (1).xlsx`, instead of replacing the old one.

Back, Forward, Reload, and **Actual Size** have no keyboard shortcuts in the app, because the editors already use those keys. Editor keyboard shortcuts work the same as in a browser, except that `⌘+,` opens Settings, so in Docs press `Ctrl+⌘+-` for subscript. See the shortcuts for [Sheets](https://wafflebase.io/docs/sheets/keyboard-shortcuts.md), [Docs](https://wafflebase.io/docs/docs-editor/keyboard-shortcuts.md), [Slides](https://wafflebase.io/docs/slides/keyboard-shortcuts.md), [Notes](https://wafflebase.io/docs/notes/keyboard-shortcuts.md), [Board](https://wafflebase.io/docs/board/keyboard-shortcuts.md), and [Forms](https://wafflebase.io/docs/forms/keyboard-shortcuts.md).

## Close windows and quit

- Closing the last window doesn't quit the app. It keeps running in the Dock. Click its Dock icon to open a window again.
- To quit, choose **Quit Wafflebase** in the **Wafflebase** menu or press `⌘+Q`.
- If your latest edits haven't been saved to the server yet, closing a window or quitting asks before it goes ahead. Wait for **Saving…** to finish, or close anyway and lose those edits.
- When you open the app again, it reopens the windows and tabs you had open.
- A window you hide, minimize, or cover keeps receiving your collaborators' changes, so it's up to date when you come back to it. This needs macOS 14 Sonoma or later.

## Keep the app up to date

The app checks for a new version when it starts and once a day. It downloads the update in the background and installs it when you quit, so the next launch runs the new version.

On a Mac where your account can't change the app (for example, an admin installed it in **Applications** for everyone), the app can't install updates when you quit. Use **Check for Updates…** and click **Restart Now** instead, and enter an administrator's password when macOS asks.

To check now:

1. Open the **Check for Updates…** menu item, next to **Change server…**.
2. If an update is available, click **Restart Now** to install it, or **Later** to install it when you quit.

If you already have the latest version, the app says **You're up to date**.

The editors and their features come from the server, not from the app. When your server is upgraded, you get the new features without updating the app.

## Use the app offline

When the app can't reach the server, it shows **Can't reach** and the server's address, with the likely cause. It tries again on its own, and opens the server as soon as it answers. Click **Try again** to check now, or **Change server…** to pick another server. If it keeps failing, see [**Can't reach** appears in the desktop app](https://wafflebase.io/docs/start/troubleshooting.md#can-t-reach-appears-in-the-desktop-app).

After you've used the app online once, it can start with no connection. It then shows **You're offline**. Your documents are stored on the server, so they open again once the connection is back.

If the connection drops while a document is open, the app works like a browser tab. See [Edit together](https://wafflebase.io/docs/collaborate/edit-together.md) for what the **Saving…**, **Reconnecting…**, and **Not saved** indicators mean.

## Set up your server

For team admins who run their own Wafflebase:

- Run a recent version of Wafflebase. An older server can't sign in from the desktop app, and the app says so.
- Serve sign-in over `https://`, the same rule as CLI sign-in. See [Allow desktop app sign-in](https://wafflebase.io/docs/developers/self-hosting/sign-in.md#allow-desktop-app-sign-in).
- Tell your team to enter the address the server redirects to after sign-in (`FRONTEND_URL`), not an alias. With an alias, sign-in ends in the browser instead of the app.

## Known limitations

- Windows and Linux versions are coming later. iPhone and iPad have their own [App Store app](https://wafflebase.io/docs/start/ios.md).
- There is no Mac App Store version. Install the app from the download link above.
- Google sign-in isn't available in the app yet. Use GitHub or Apple, or use Google in a web browser.
- No offline editing. Documents open only while the app can reach the server.
- The app connects to one server at a time.
- A Wafflebase link you click in another app, such as email or chat, opens in your browser, not in the desktop app.

## Related

- [Getting started](https://wafflebase.io/docs/start/getting-started.md): build and share your first sheet
- [Use the iPhone and iPad app](https://wafflebase.io/docs/start/ios.md): install Wafflebase from the App Store
- [Use Wafflebase on a phone](https://wafflebase.io/docs/start/phone.md): what works on a small screen
- [Troubleshooting](https://wafflebase.io/docs/start/troubleshooting.md): fix sign-in and connection problems in the app
- [Sign-in providers](https://wafflebase.io/docs/developers/self-hosting/sign-in.md): set up sign-in on your own server
