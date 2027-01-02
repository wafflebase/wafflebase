# Chat with your team

> Documentation index: https://wafflebase.io/docs/llms.txt

Talk with your workspace in channels, direct messages, and threads, mention people, react to messages, and share files.

Chat is off in a new workspace until a workspace owner turns it on. Once it is on, **Chat** is the first item in the sidebar, and the workspace opens on it unless you last worked in **Documents**. Every workspace has a **#general** channel that every member is in.

::: info Before you start
- Chat is for workspace members. People on a [share link](https://wafflebase.io/docs/collaborate/share.md) can't see it.
- A message can be up to 4,000 characters.
- Chat works on a phone. See [On a phone](#on-a-phone).
:::

## Turn chat on or off

1. In the sidebar, click **Settings**.
2. Under **Chat**, switch **Workspace chat** on.

Chat appears for every member: the **Chat** item in the sidebar, the chat panel in each editor, and the **Online** list. Only a workspace owner can change the switch; other members see it greyed out.

Turning chat off hides all of it again. Channels and messages are kept, so turning it back on shows them as they were.

While chat is off, nobody can post, connected apps and bots included, and nobody gets chat notifications. Messages a bot had not started on wait until chat is back on and it listens again. If chat went off while a bot was working on a message, its answer isn't posted, so send that message again.

## Find your way around

The Chat page has three columns:

- **Channel list** on the left, grouped into **Channels**, **Direct messages**, and a collapsed **Archived** section. A bold name has unread messages; a number counts mentions, or unread messages in a direct message.
- **Conversation** in the middle, with the channel's topic, **Files**, members, and **⋯** (**Channel actions**) in its header.
- **Thread** or search results on the right, when you open one.

![The #q4-planning channel with the channel list on the left and a thread open on the right](https://wafflebase.io/docs/images/collaborate/chat-overview.png)

To jump anywhere, click **Search** in the app sidebar, or press `⌘+K` / `Ctrl+K` on any page of the workspace. Type part of a channel, person or document name and press `Enter`.

## Get started from #general

A new workspace's **#general** starts with a welcome message from Wafflebase. Use its buttons to make something real:

- **Create a document** opens a new, blank doc.
- **Browse templates** opens the template gallery.
- **Invite teammates** opens the workspace's members settings. Only a workspace owner sees it.

If **#general** has no messages at all, its intro offers **Invite people** (owners only) and **Go to Documents** instead.

## Create a channel

1. Click **+** (**New channel**) next to **Channels**.
2. Enter a **Name**, such as `q4-planning`. Start with a letter or number, and use lowercase letters, numbers, Hangul, `-`, and `_`; spaces become dashes.
3. Optionally add a **Topic**.
4. To limit who can read it, check **Make private**.
5. Click **Create channel**.

The new channel opens on its intro: its name, its topic, and **Add people** and **Add a topic** (**Edit topic** once it has one), for whoever may use them.

Channel names are unique in a workspace, private channels included. Anyone in the workspace can read a public channel; only the people in a private channel can read it.

## Join or leave a channel

1. Click **Browse channels** in the channel list. It appears when there are public channels you haven't joined.
2. Click **Preview** to read a channel first, or **Join** to join it.

To leave, open the channel and select **⋯ > Leave channel**. For a private channel the item is **Leave channel…** and asks first, and you need an invite from a member to come back. You can't leave **#general**. The last member of a private channel can't leave it either; archive it instead.

## Add people to a channel

1. Open the channel and select **⋯ > Add people**.
2. Search for people and pick them.
3. Click **Add**.

They can read the channel's whole history. To see or remove members, click the member count in the channel header. Everyone in **#general** is added automatically when they join the workspace.

## Rename, change the topic, or archive a channel

1. Open the channel and click **⋯** (**Channel actions**).
2. Select **Rename channel…**, **Edit topic…**, or **Archive channel…**.
3. Confirm in the dialog.

Links to a renamed channel keep working. An archived channel moves to **Archived** in the channel list: everyone who could read it still can, but nobody can post. Select **⋯ > Unarchive channel** to open it again.

| Who can | Public channel | Private channel |
|---|---|---|
| Rename, edit the topic, archive | Its creator or a workspace owner | Any member of the channel |
| Add people | Any member of the channel | Any member of the channel |
| Remove people | Its creator or a workspace owner | Its creator or a workspace owner |

**#general** can be renamed, but not archived or left.

## Send a direct message

1. Click **+** (**New message**) next to **Direct messages**.
2. Pick one person, or up to 7 for a group conversation.
3. Click **Start conversation**.

You can also pick a person in **Search**, or click someone's avatar and then **Message**. Picking the same people again opens the existing conversation. A direct message's people can't be changed later.

## Send, edit, and delete messages

- **Send**: type in the box at the bottom and press `Enter`. Press `Shift+Enter` for a new line.
- **Edit**: hover your message, click **⋯** (**More actions**), and select **Edit message**. Or press `↑` in an empty message box to edit your last message. Press `Enter` to save. Edited messages show *(edited)*.
- **Delete**: select **⋯ > Delete message**, then **Delete**.

You can edit or delete only your own messages. A workspace owner can also delete anyone's message in a channel they can read. If a message doesn't send, it shows **Not sent** with **Retry** and **Discard**.

What you type and don't send stays as a draft for that channel in this browser, marked with a pencil in the channel list.

To format a message with bold, lists, code, and links, see [Chat formatting and shortcuts](https://wafflebase.io/docs/collaborate/chat-reference.md).

## Reply in a thread

1. Hover a message and click **Reply in thread**.
2. Type your reply and press `Enter`.

To post the reply in the channel too, check **Also send to #channel** first (**Also send to the conversation** in a direct message). A message with replies shows the count; click it to open the thread. Threads don't nest.

## Mention people

1. Type `@` in a message.
2. Keep typing to filter, then press `Enter` or `Tab` to pick a person.

The person gets a notification. A message that mentions you is highlighted.

To notify a whole channel, mention `@channel`, or `@here` for only the people active now. When six or more people would be notified, you're asked to confirm. You can notify a channel at most twice in 10 minutes, and `@channel` and `@here` don't work in direct messages.

## React to a message

1. Hover a message and click one of the quick reactions, or **Add reaction** to pick any emoji.
2. Click a reaction under a message to add or remove yours.

Hover a reaction to see who added it. Reactions don't notify anyone. A message can have up to 20 different emoji.

To add your team's own emoji, click **Add emoji** in the picker, or open **Settings > Emoji**. Use a PNG, GIF, or WebP image of up to 256 KB. A GIF or another animated image can be at most 1,024 pixels wide and high; larger still images are scaled down for you. Everyone in the workspace can then type `:name:`. Only the person who added an emoji or a workspace owner can delete it.

## Share a file

1. Drag a file into the conversation, paste it, or click the paperclip (**Upload a file**).
2. Wait for **Uploading** to finish, then press `Enter`.

The file is saved as a document at the top of your workspace, and the message links to it. Files can be up to 100 MB, or 25 MB for images. To see every document linked in a channel, click **Files** in the channel header.

::: warning A shared file is a workspace document
Every workspace member can open it, even when you share it in a private channel or a direct message.
:::

### On a phone

- The Chat page shows one thing at a time: the channel list, then a conversation, then a thread. Tap the back arrow to go up a level. It does this in any window narrower than 768 pixels.
- There's no hover toolbar. Press and hold a message, or tap it and then **⋯** (**Message actions**), to react, reply, copy a link, edit, or delete.
- Press and hold a channel in the list for **Mark as read**, **Copy link**, and **Leave channel**.

## Known limitations

- There's no mute or per-channel notification setting.
- Drafts are kept in the browser where you typed them, for 30 days.
- Channels and messages can't be exported.
- Chat has no webhooks, and the REST API can't read or post messages. To have Claude answer in chat, see [Put a bot to work](https://wafflebase.io/docs/developers/bots.md).

## Related

- [Discuss a document in chat](https://wafflebase.io/docs/collaborate/chat-and-documents.md) to chat beside an open document.
- [Catch up on chat](https://wafflebase.io/docs/collaborate/chat-catch-up.md) for unread messages, search, and notifications.
- [Chat formatting and shortcuts](https://wafflebase.io/docs/collaborate/chat-reference.md) for message formatting and keyboard shortcuts.
- [Report a message and block someone](https://wafflebase.io/docs/collaborate/report-and-block.md) if someone's messages are a problem.
