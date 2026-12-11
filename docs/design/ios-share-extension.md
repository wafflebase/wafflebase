# iOS Share Extension

## Summary

Wafflebase shows up in the iOS share sheet. A photo, file, link or text
shared from another app goes to a **workspace** the user picks, and then to
either a **chat channel** (posted as a message, like the composer's
paperclip) or a **folder** (saved as pdf/image/file documents, like the
documents list's upload).

The extension is a separate process with its own container, and the app's
sign-in lives only in the WKWebView's httpOnly cookies
([desktop-app.md](desktop-app.md) §3). So the extension carries its own
credential: a **share token**, user-scoped, device-bound, revocable, and
accepted **only** by the `/share/*` routes.

## Goals

- Wafflebase appears in the share sheet's app row for images, movies,
  files, URLs and text.
- Pick a workspace, then Chat (a channel or DM the user belongs to) or
  Folder (the workspace root or any folder), optionally add a message
  (chat only), and send without opening the app.
- The credential the extension holds can do nothing but this: list the
  user's workspaces, channels and folders, upload, and post.

## Non-goals

- The suggestions row of recent conversations (`INSendMessageIntent`
  donations). A follow-up; it needs this extension first.
- Android. Opening the app from the extension.
- Sharing to a server other than the one the app is currently signed in to.

## Credential: the share token

| | |
|---|---|
| Format | `wfs_` + 32 random bytes, base64url |
| Stored (server) | `ShareToken` row: sha256 of the token, `userId`, `deviceId`, `expiresAt` (30 days), `revokedAt`, `lastUsedAt` |
| Stored (device) | iOS Keychain, access group = the App Group `group.io.wafflebase.app`, `kSecAttrAccessibleAfterFirstUnlock`, never in files or `UserDefaults` |
| Accepted by | `ShareTokenGuard` on `ShareController` only. `JwtAuthGuard` and `CombinedAuthGuard` never accept it (a `wfs_` bearer fails JWT verification, and the API-key path only takes `wfb_`) |
| Minted by | `POST /auth/share-tokens` with the cookie session (`JwtAuthGuard`) |
| Rotated | Minting for a `deviceId` revokes that user's earlier tokens for the same `deviceId` |
| Revoked | `DELETE /auth/share-tokens/:deviceId` (cookie session) on sign-out; expiry |

### How the token reaches the Keychain

The remote origin still gets no IPC. The direction is native → page, the
same as the APNs token ([desktop-app.md](desktop-app.md) §11, `push.rs`),
plus a return value:

1. After a frontend page finishes loading in the main window, on the
   chosen server's frontend origin, the shell reads the window's URL every
   2 s, up to 10 times, as push does: the app opens every server on
   `/login`, and the frontend routes a signed-in user off it without a page
   load. On a signed-in page the shell checks the Keychain item. If it is
   missing, for another server, minted 7 days ago or more, or expiring
   within a day, it calls `WKWebView callAsyncJavaScript` in the
   **page world** (`deviceId` passed as an argument):
   `const grant = await window.__WAFFLEBASE_SHARE__?.mintToken(deviceId) ?? null; return grant === null ? null : JSON.stringify(grant);`.
   A null answer is retried once 3 s later, then left to the next page
   load. One mint runs at a time.
2. The frontend installs `window.__WAFFLEBASE_SHARE__` only while signed in.
   `mintToken(deviceId)` posts to `POST /auth/share-tokens` with its cookies,
   remembers `deviceId` in `localStorage` (`wafflebase.shareDeviceId`) and
   resolves to `{ token, expiresAt, backend, user: { name, email } }` where
   `backend` is the absolute backend API base the frontend talks to
   (`VITE_BACKEND_API_URL` resolved against the page, path prefix kept, no
   trailing slash). Any failure resolves to `null`. It uses plain `fetch`,
   so an expired access cookie yields `null` rather than a sign-in redirect.
3. The shell checks the answer (`wfs_` + base64url token, http(s)
   `backend`, future RFC 3339 `expiresAt`) and writes
   `{ server, backend, token, expiresAt, mintedAt, user }` to the Keychain
   item (service `io.wafflebase.share`, account `credentials`), with both
   times normalized to `YYYY-MM-DDTHH:MM:SSZ`, but only if the window is
   still on a signed-in page of the same server. One item: the app is
   signed in to one server at a time.
4. A window that stays on `/login` through the polling deletes the item.
   The frontend's sign-out calls `DELETE /auth/share-tokens/:deviceId`
   before it clears the session.

`deviceId` is a lowercase v4 UUID the shell generates once and keeps in
the same Keychain access group (account `device-id`,
`AfterFirstUnlockThisDeviceOnly`, so a backup restored onto another phone
does not share it), and a reinstall that keeps the Keychain keeps rotating
the same server rows. The server lowercases device ids.

**Why the page world and not an isolated content world.** The token is for
the server whose page answers. A hostile server the user once picked can
only hand the shell a token for itself, which the extension then sends back
to that same `backend`. It never sees another server's token: the item is
replaced, not merged, when the server changes.

## API (`/share`, share token only)

All routes take `Authorization: Bearer wfs_…`. Workspace routes check that
the token's user is a member; channel routes check channel membership with
the chat's existing access rules.

| Route | Answer |
|---|---|
| `GET /share/me` | `{ user: { id, name, email }, workspaces: [{ id, name }] }` |
| `GET /share/workspaces/:wid/channels` | `[{ id, kind: "public"\|"private"\|"dm", name, lastMessageAt }]`, the non-archived channels the user has joined, most recent first. A DM's `name` is the other members' names |
| `GET /share/workspaces/:wid/folders` | `[{ id, name, parentId }]`, every folder, flat |
| `POST /share/workspaces/:wid/uploads` | multipart, below |

`POST /share/workspaces/:wid/uploads` fields:

- `files`: 0–10 files, each under the generic-file size rules
  (`classifyUploadKind`, `uploadSizeError`'s server-side equivalents).
- `target`: `channel` or `folder`.
- `channelId`: required for `channel`.
- `folderId`: optional for `folder`; absent means the workspace root.
- `text`: optional, chat only, at most the chat body limit.
- `clientId`: optional, chat only, the message idempotency key.

Every file becomes a pdf/image/file document through the same path as
`POST /files` + document create (never converted). For `channel` the
documents go to the workspace root, as the composer's do (`chat.md`
Non-goals, `share-file.ts`), and one message is posted: `text`, then each
document's URL on its own line, which the server resolves into cards. With
no files, `channel` needs `text` (a shared link or note); `folder` needs at
least one file.

Answer: `{ documents: [{ id, type, title, url }], message?: { id, channelId } }`.
`user.id` in `/share/me` is a number; every other id is a string.

Refusals: a workspace the user is not in, or a channel they cannot read,
is 404 (chat's rule); a folder of another workspace, `text` on a `folder`
share, `folderId` on a `channel` share, an oversized file, more than 10
files, or a body past the chat limit is 400; an archived channel is 409.
A retried `clientId` that already landed answers the earlier message and
stores nothing. Document links are `<FRONTEND_URL origin>/<route>/<id>`,
without the router basename (chat's link parser accepts any prefix).

## Extension (`ShareExtension` target)

- `com.apple.share-services`, bundle id `io.wafflebase.app.share`, SwiftUI,
  iOS 16.4 like the app. Declared in `gen/apple/project.yml` and embedded in
  the app target. Both targets get the App Group entitlement.
- Activation rule: up to 10 images, 10 movies, 10 files, 1 web URL, text.
- Flow: read the Keychain item → none: "Open Wafflebase and sign in" →
  workspaces (`/share/me`) → Chat | Folder → channel list or folder tree →
  message field (chat) → Send. The last workspace and destination are kept
  in the App Group's `UserDefaults` (ids only, no credentials).
- Uploads stream from a temporary multipart file (`URLSession` upload from
  file): share extensions are killed past roughly 120 MB of memory.
- 401 → "Open Wafflebase to sign in again".

## Risks

- **A new credential type.** Bounded by scope (`/share` only), device,
  30-day expiry and revocation. It is minted only from a live cookie
  session, never from the token itself.
- **Signing.** The new App ID and App Group must exist in the developer
  account (Xcode automatic signing creates them). The App Store build's
  distribution profiles must include the extension.
- **`tauri ios init` regeneration** rewrites `gen/apple`; the extension's
  target lives in `project.yml`, which is committed, as the app's is.
