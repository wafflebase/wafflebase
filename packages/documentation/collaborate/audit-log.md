---
title: Check who changed access
description: See who shared, moved, or deleted documents and who joined or left a workspace, and download the list.
type: how-to
audience: editor
---

# Check who changed access

See who shared, moved, or deleted documents and who joined or left a workspace, and download the list.

::: info Before you start
- You are an owner of the workspace. Members can't see the audit log.
- The log starts when your server gets this feature. Earlier changes aren't in it.
:::

## Open the audit log

1. In the sidebar, click **Settings**.
2. Scroll to **Audit log** and click **View audit log**.

The newest event is first. Each one shows what happened, who did it, and when. When someone used an API key or a connected app, its name is under theirs. Click **Load more** for older events.

## Find an event

Use the filters above the list:

- **Activity** picks one kind of event, or everything about one subject, such as **All: Share links**.
- **Person** picks who did it.
- **From** and **To** pick the days, both included.

If nothing matches, click **Clear filters** to start over.

## Download the events

1. Set the filters to what you need.
2. Click **Download CSV**.

The file opens in a spreadsheet. It holds up to 50,000 events, newest first. A message tells you if there were more; pick a shorter period to get the older ones. Times in the file are in UTC.

## Check what is recorded

| Subject | Events |
|---------|--------|
| Share links | Created, revoked, with the role and expiry |
| PDF download links | Created by an agent or the API, with the document and expiry |
| API keys | Created, revoked |
| Invites | Created, revoked, used |
| Members | Joined, removed, left, role changed |
| Documents | Moved to the Trash, restored, deleted for good, moved to another folder or workspace |
| Folders | Deleted, moved to another workspace, with how many documents were inside |
| Workspace | Renamed, URL changed, chat turned on or off |
| Webhooks | Created, changed, deleted |

When you delete or move several documents at once, each has its own event. A folder has one.

## Known limitations

- Opening and editing documents isn't recorded. Use [version history](/collaborate/version-history) to see earlier content.
- Creating, renaming, and copying documents isn't recorded.
- Events are kept for one year, unless your server's operator chose another period.
- When someone deletes their account, their events stay but show **Deleted account** instead of their name.
- The log can't be edited or cleared.

## Related

- [Manage workspaces and members](/collaborate/workspaces) to remove a member or revoke an invite.
- [Share a document](/collaborate/share) to revoke a share link.
- [Delete and restore documents](/collaborate/trash) to bring a document back.
