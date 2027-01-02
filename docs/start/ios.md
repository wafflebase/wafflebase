# Use the iPhone and iPad app

> Documentation index: https://wafflebase.io/docs/llms.txt

Install the Wafflebase app on an iPhone or iPad, sign in, connect it to your team's server, and manage notifications.

The app opens the same Wafflebase you use in a browser. Your account, documents, and share links are the same on every device.

::: info Before you start
- One app for iPhone and iPad. It needs iOS 16.4 or later.
- Sign in with GitHub or Apple. Google sign-in isn't available in the app.
- Documents need a connection to the server. You can't edit offline.
:::

## Install the app

1. On your iPhone or iPad, open [Wafflebase on the App Store](https://apps.apple.com/app/id6842273939).
2. Tap **Get**.
3. Open **Wafflebase** from the Home Screen.

The first time you open it, the app connects to the official server, [wafflebase.io](https://wafflebase.io). To use your team's own server, see [Connect to your team's server](#connect-to-your-team-s-server).

## Sign in

1. In the app, tap **Continue with GitHub**, or **Continue with Apple** if your server offers it.
2. Safari opens on **Continue signing in to the Wafflebase app?** Tap **Continue**.
3. Sign in with GitHub or Apple, and approve the request if it asks.
4. When Safari asks to open Wafflebase, allow it.

The app comes back to the front and opens your workspace. You stay signed in the next time you open the app.

Tap **Continue** only if you tapped sign in inside the app a moment ago. If that page appears at any other time, close it.

If sign-in doesn't finish, the app shows **Sign-in did not finish** with the reason. See [Troubleshooting](https://wafflebase.io/docs/start/troubleshooting.md#this-server-has-sign-in-from-the-wafflebase-app-turned-off).

## Connect to your team's server

If your team runs its own Wafflebase, point the app at it. The app connects to one server at a time.

**Change server…** is in your account menu, which appears once you're signed in. It's also on the **Can't reach** page and on **Sign-in did not finish**.

1. Open the sidebar (on iPhone, tap **More** at the bottom of the screen), open your account menu at the bottom of it, and tap **Change server…**.
2. Under **Server address**, enter the address you open Wafflebase at in a browser, for example `https://wafflebase.example.com`.
3. Tap **Connect**.

![Server picker on an iPhone with a Server address field, Connect, and Use wafflebase.io](https://wafflebase.io/docs/images/start/ios-change-server.png)

The app opens that server's sign-in page and remembers it the next time you open the app. The address must start with `https://`. Plain `http://` works only for `localhost`.

To go back to the official server, open **Change server…** and tap **Use wafflebase.io**.

The server must allow sign-in from the app. If it doesn't, the app says so. Ask the server's administrator to follow [Allow sign-in from the iOS app](https://wafflebase.io/docs/developers/self-hosting/sign-in.md#allow-sign-in-from-the-ios-app).

## Get notifications

After you sign in, the app asks whether it can send you notifications. Tap **Allow** to get them.

- Everything that appears under the bell in Wafflebase is also sent to your device: mentions, replies, direct messages, and the rest.
- Several messages in one direct message conversation show as one notification, with the newest message.
- Tap a notification to open the document or conversation it's about.

To turn notifications off or change how they appear, open the iOS **Settings** app and go to **Notifications > Wafflebase**.

Signing out, or changing to another server, stops notifications to that device.

::: info Notifications on your own server
The App Store app gets notifications from wafflebase.io only. Connected to a self-hosted server, it works the same but sends no notifications. Use the bell in the app instead.
:::

## Use the app on iPhone and iPad

The layout follows the screen width, as in a browser:

- **iPhone:** you get the phone layout. See [Use Wafflebase on a phone](https://wafflebase.io/docs/start/phone.md) for where the controls move and which gestures apply.
- **iPad and iPhone Duo:** when the screen is 640 points wide or more, such as any iPad or an unfolded iPhone Duo, you get the same layout as on a computer, with the sidebar and full toolbars.

![Wafflebase on an iPad in landscape, with the sidebar and the full layout used on a computer](https://wafflebase.io/docs/images/start/ios-ipad-layout.png)

Links to other websites, and to this documentation, open in Safari. A link that would open a new tab in a browser opens in the app's one window instead.

## Delete your account

1. Open the sidebar, open your account menu at the bottom of it, and tap **Account settings**.
2. Tap **Account**, then **Delete account**.
3. Check what happens to your workspaces. Workspaces only you are in are deleted with their documents. You leave the others, and what you created stays there.
4. Type your email address to confirm, and tap **Delete account**.

::: danger
Deleting your account is permanent and can't be undone.
:::

If you're the only owner of a workspace that has other members, invite another owner or remove the other members first. The dialog lists those workspaces.

## Keep the app up to date

The App Store updates the app. The editors and their features come from the server, so when your server is upgraded, you get the new features without updating the app.

## Known limitations

- No offline start. The app needs to reach the server to open Wafflebase, and shows **Can't reach** until it does.
- No Mac App Store version. On a Mac, use the [desktop app](https://wafflebase.io/docs/start/desktop.md).
- The app connects to one server at a time.
- The app has one window. You can't open two documents side by side.
- The App Store app sends notifications from wafflebase.io only.

## Related

- [Use Wafflebase on a phone](https://wafflebase.io/docs/start/phone.md): what works on a small screen
- [Use the desktop app](https://wafflebase.io/docs/start/desktop.md): install Wafflebase on a Mac
- [Troubleshooting](https://wafflebase.io/docs/start/troubleshooting.md): fix sign-in and connection problems
- [Sign-in providers](https://wafflebase.io/docs/developers/self-hosting/sign-in.md): let the app sign in to your own server
