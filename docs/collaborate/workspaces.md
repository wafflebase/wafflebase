# Manage workspaces and members

> Documentation index: https://wafflebase.io/docs/llms.txt

A workspace holds your documents, folders, data sources, and API keys, and its members are the people who can open them.

Every member can open and edit every document in the workspace. To share one document with someone outside it, use a [share link](https://wafflebase.io/docs/collaborate/share.md) instead.

## Create a workspace

You already have one: the first time you sign in, Wafflebase creates **&lt;your username&gt;'s Workspace** and makes you its owner.

1. Click the workspace name at the top of the sidebar.
2. Select **New workspace**.
3. Enter a name and click **Create**.

The new workspace opens, and you are its owner.

## Switch workspaces

1. Click the workspace name at the top of the sidebar.
2. Select the workspace you want.

The workspace opens on **Documents**. Where the workspace has [chat](https://wafflebase.io/docs/collaborate/chat.md) turned on, it opens where you last worked in it, on **Chat** or **Documents**, and on **Chat** the first time. Each workspace has its own address, `/w/<workspace-url>`, and its own documents, templates, data sources, and trash.

![Sidebar workspace switcher open with two workspaces and New workspace](https://wafflebase.io/docs/images/collaborate/workspaces-switcher.png)

To reorder the list, drag a workspace by its handle. The order is yours alone.

### On a phone

Tap **More** in the bar at the bottom of the screen to open the sidebar, then use the switcher the same way. The sidebar closes when you pick a workspace.

## Invite someone

::: info Before you start
- Only an owner can invite.
- Wafflebase doesn't send email. You copy the link and send it yourself.
:::

1. In the sidebar, click **Settings**.
2. Under **Invites**, click **Create invite link**.
3. In the new row, click the copy icon (**Copy invite link**).
4. Send the link to the person you want to invite.

When they open the link, they sign in if needed, click **Join workspace**, and land in the workspace as a member. They join the **#general** [chat](https://wafflebase.io/docs/collaborate/chat.md) channel either way, so it is there for them once chat is turned on. Opening it as an existing member changes nothing. The workspace owners and the person who created the invite get a [notification](https://wafflebase.io/docs/collaborate/comments.md#get-notified) when someone joins.

::: warning An invite link works for anyone who has it
The link isn't tied to an email address, never expires, and can be used by more than one person. Treat it like a password and revoke it when you're done.
:::

![Settings page with the Members table and one invite row with copy and revoke icons](https://wafflebase.io/docs/images/collaborate/workspaces-invites.png)

## Revoke an invite

1. Open **Settings**.
2. Under **Invites**, click the trash icon (**Revoke invite**) in the invite's row.

The link stops working right away. People who already joined with it stay members.

## Remove a member or leave

1. Open **Settings**.
2. Under **Members**, click the trash icon (**Remove member**) in the person's row.
3. Read what the removal will delete or turn off, then click **Remove**, or **Leave** for yourself.

An owner sees the icon on every member's row, but never on an owner's row. A member sees it only on their own row, which is how you leave a workspace.

When someone is removed:

- They lose access to every document, folder, and data source in the workspace. Their other workspaces are unaffected.
- The documents they created stay in the workspace and keep them as the author.
- Their API keys for this workspace are revoked for good. Adding them back doesn't bring the keys back.
- Private chat channels that only they belonged to are deleted, messages included.
- Webhooks they created are turned off. Another owner can turn one back on, which makes that owner its creator. See [Webhooks](https://wafflebase.io/docs/developers/webhooks.md).

## Rename the workspace or change its URL

1. Open **Settings**.
2. Edit **Workspace name** or **Workspace URL**.
3. Click **Save** next to the field you changed.

Only an owner can save these changes; a member who tries sees *Couldn't update the workspace*. Links to documents keep working after a URL change, but links to the old `/w/<workspace-url>` address stop working.

## Delete a workspace

::: danger Deleting a workspace can't be undone
It permanently deletes every document, folder, data source, invite, API key, chat channel, and message in it. Deleted documents don't go to the [Trash](https://wafflebase.io/docs/collaborate/trash.md).
:::

1. Open **Settings** as an owner.
2. Under **Delete workspace**, click **Delete this workspace**.
3. Type the workspace's name to confirm.
4. Click **Delete workspace**.

You can't delete your last workspace.

## See workspace analytics {#see-who-viewed-shared-documents}

**Analytics** in the sidebar has up to four tabs:

- **Overview**: views by members and through [share links](https://wafflebase.io/docs/collaborate/share.md), and the most viewed documents. View counts need to be set up on the server; without them the tab says so and the others still work.
- **Realtime**: who is online and which documents are open now.
- **Content**: how many documents there are, what was created or edited, storage used, and documents nobody has edited in 90 days.
- **Sharing**, for owners only: the workspace's share links, up to the 100 most recent. To revoke several at once, select them and click **Revoke links**.

To see one document's numbers:

1. In the sidebar, click **Analytics** and stay on **Overview**.
2. Pick a date range: **Last 7 days**, **Last 30 days** (the default), **Last 90 days**, or **All time**.
3. Click **Details** in the document's row under **Most viewed documents**.

A document's page adds **Returning visitors**, **Avg. dwell**, and views per share link. **Details** appears only on documents you created, or on every document if you own the workspace.

To stop recording the documents you open as a member, open **Account settings > Privacy** and turn off **Record my document views**. Documents you open through a share link still count, without your name. Earlier views stay in the counts.

## Check what each role can do

A workspace has two roles. Whoever creates it is the **owner**, and everyone who joins with an invite link is a **member**.

Some actions need you to *manage* the document or folder: you created it, or you own the workspace.

| Action | Member | Owner |
|---|---|---|
| Open, create, edit, rename, and copy documents | Yes | Yes |
| Comment, and see version history | Yes | Yes |
| Move a document, or move it to the Trash | Ones you created | Yes |
| Restore or delete forever from the Trash | Ones you created | Yes |
| Create and rename folders | Yes | Yes |
| Move or delete a folder | Ones you created | Yes |
| Create a viewer share link | Yes | Yes |
| Create an editor share link, or publish a template | Ones you created | Yes |
| Revoke a share link | Links you created, and any link on documents you created | Any link |
| Use and edit data sources | Yes | Yes |
| Create API keys, and see and revoke them | Your own | Everyone's |
| Delete a chat message | Your own | Any message in a channel you can read |
| Invite people and revoke invites | No | Yes |
| Remove a member | Only yourself | Any member |
| Rename the workspace or change its URL | No | Yes |
| Delete the workspace | No | Yes |

Roles are fixed. The app has no way to promote a member, transfer ownership, or let an owner leave, so decide who should own a workspace before you invite people.

::: warning Folders don't restrict access
Every member can open every document, whatever folder it's in. Keep content that some members shouldn't see in a separate workspace.
:::

Data source connections belong to the workspace, so any member can query them with the saved credentials. See [Connect a database](https://wafflebase.io/docs/sheets/connect-a-database.md).

## Known limitations

- Invite links from Settings always add a member and never expire.
- An owner can't leave a workspace or be removed from it in the app.
- People who open a share link aren't members. They can't be mentioned or notified.

## Related

- [Share a document](https://wafflebase.io/docs/collaborate/share.md) with people outside the workspace.
- [Folders](https://wafflebase.io/docs/collaborate/folders.md) to organize a workspace's documents.
- [Concepts](https://wafflebase.io/docs/start/concepts.md) for how workspaces, share links, and templates relate.
- [Chat with your team](https://wafflebase.io/docs/collaborate/chat.md) to talk with the workspace's members.
- [Check who changed access](https://wafflebase.io/docs/collaborate/audit-log.md) in the audit log.
- [API quickstart](https://wafflebase.io/docs/developers/api/quickstart.md) to create and use an API key.
