---
title: Review what an agent changed
description: See which versions an AI agent saved, take a snapshot before a big edit, restore an earlier version, and send feedback through comments.
type: how-to
audience: agent
---

# Review what an agent changed

Check an AI agent's work in version history and comments, and roll it back if you need to.

An agent's edits appear live, like a teammate's. Most of them change only what they name, so edits people make at the same time are kept. Version history and comments are where you check the result and ask for changes.

::: info Before you start
- Open the document from your workspace. Share links have no version history.
- Presentations have no version history on a phone.
:::

## Find the versions an agent saved

1. Open the document.
2. Click the clock icon (**Show version history**) in the header.

A version an agent saves names the app: **By you via Claude** when your own connection saved it, or **Via ChatGPT** when someone else's did. Agents save a version when you ask for a snapshot and right before they restore. Their other edits land in **Automatic** versions, which don't say who made them.

Click **Preview** on a version to see the document as it was. See [Use version history](/collaborate/version-history).

## Take a snapshot before a big edit

1. Before a large or risky request, ask the agent to save a version first, for example: "Snapshot this doc as Before rewrite, then rewrite the introduction."

The agent runs `snapshot_document`, and the version appears at the top of version history with the name you gave it. If the edit goes wrong, you can restore it.

## Restore an earlier version

1. Open version history and click **Restore** on the version you want.
2. In **Restore this version?**, click **Restore this version**.

You can also ask the agent: "Restore the Before rewrite version of this doc." It finds the version with `list_revisions` and runs `restore_revision`. Claude and ChatGPT ask you to confirm first.

Either way, the whole document goes back to that version, and the current state is saved as **Before restore**. To undo the restore, restore **Before restore**.

::: warning A restore replaces everyone's work
Restoring rolls back every change since that version, including your teammates' edits and comments. Check the version in **Preview** first.
:::

## Ask for changes in comments

1. Comment on the part you want changed, as you would for a teammate. See [Comment and mention people](/collaborate/comments).
2. Ask the agent to work through the open comments, for example: "Address the open comments on the launch plan and resolve them."

The agent reads the threads with `comments_list`, makes the changes, replies with what it did, and resolves each thread. Its replies show your name, not the app's. Reopen a thread from the **Resolved** tab if you disagree.

## Related

- [Use version history](/collaborate/version-history) for previews and older versions.
- [Recipes for AI agents](/agents/recipes) for a full comment-review prompt.
- [Permissions and safety](/agents/security) for which actions ask you first.
