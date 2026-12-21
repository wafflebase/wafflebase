---
title: Connect an AI agent
description: Add Wafflebase to Claude, ChatGPT, Claude Code, or another MCP client, approve access to one workspace, and disconnect it later.
type: how-to
audience: agent
---

<script setup>
import ClientTabs from "../.vitepress/theme/components/ClientTabs.vue";
</script>

# Connect an AI agent

Add Wafflebase to Claude, ChatGPT, Claude Code, or another AI agent so it can work in one of your workspaces.

Every agent connects to a Wafflebase server URL and asks you to sign in and approve access. Which URL you use depends on where your workspace lives:

| Your workspace is on | Server URL |
|---|---|
| wafflebase.io | `https://api.wafflebase.io/mcp` |
| Your team's own server | Your API address followed by `/mcp`, such as `https://api.example.com/mcp` |

The steps below use the wafflebase.io URL. On a self-hosted server, put your own URL in its place. Your server's operator sets it up with [Self-host the connector](/developers/mcp#self-host-the-connector).

::: info Before you start
- You need a Wafflebase account and a workspace.
- One connection reaches one workspace. Connect again to give an agent another one.
:::

<ClientTabs :tabs="[
  { id: 'claude', label: 'Claude' },
  { id: 'chatgpt', label: 'ChatGPT' },
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'other', label: 'Other MCP clients' },
]">
<template #claude>

## Connect Claude

Wafflebase is listed in the Claude connector directory.

1. In Claude, open **Settings > Connectors**.
2. Click **Browse connectors** and search for `Wafflebase`.
3. Select **Wafflebase**, then click **Connect**.
4. Sign in to Wafflebase if asked, and [approve access](#approve-access).

The Wafflebase tools appear in Claude's tools menu. You can also open the [Wafflebase listing](https://claude.ai/directory/wafflebase) directly. Menu names can differ by plan.

### Add a custom connector instead

Use this route for a self-hosted server, or when the directory isn't available to you.

1. In Claude, open **Settings > Connectors** and click **Add custom connector**.
2. Enter a name, such as `Wafflebase`, and the server URL.
3. Click **Add**, then **Connect**.
4. Sign in to Wafflebase if asked, and [approve access](#approve-access).

</template>
<template #chatgpt>

## Connect ChatGPT

A Wafflebase listing in the ChatGPT directory is in review. Until it is available, add Wafflebase as a custom MCP server.

1. Go to [chatgpt.com/plugins](https://chatgpt.com/plugins).
2. Click **Add** in the top right, then **Add custom MCP server**.
3. Enter a name, such as `Wafflebase`, and the server URL. Keep OAuth as the authentication.
4. Accept the notice about custom servers, then click **Create as a plugin**.
5. Sign in to Wafflebase if asked, and [approve access](#approve-access).

To use it in a chat, type `@` and the name you gave it, such as `@Wafflebase`. Menu names can differ by ChatGPT plan and version.

</template>
<template #claude-code>

## Connect Claude Code

1. In a terminal, add the server:

   ```bash
   claude mcp add --transport http wafflebase https://api.wafflebase.io/mcp
   ```

2. In Claude Code, run `/mcp`, choose `wafflebase`, and select **Authenticate**.
3. In the browser window that opens, sign in to Wafflebase if asked, and [approve access](#approve-access).

On a self-hosted server, use your own server URL in the command. The tools are available in every new Claude Code session.

To have Claude Code work through the `wafflebase` CLI on your computer instead, install the [Claude Code plugin](/developers/claude-code-plugin).

</template>
<template #other>

## Connect another MCP client

Any client that supports remote MCP servers over Streamable HTTP can connect. That includes Cursor, VS Code, and other editors that take a remote MCP server URL and sign in with OAuth.

1. Add a remote MCP server in your client with the server URL. A client configured by a JSON file usually takes an entry like this one, in Claude Code's `.mcp.json` format. Field names vary by client:

   ```json
   {
     "mcpServers": {
       "wafflebase": {
         "type": "http",
         "url": "https://api.wafflebase.io/mcp"
       }
     }
   }
   ```

2. Sign in to Wafflebase when the client asks, and [approve access](#approve-access).

If your client can't sign in with OAuth, connect it with a workspace API key instead. See [Connect with an API key](/developers/mcp#connect-with-an-api-key).

</template>
</ClientTabs>

## Approve access

Every new connection opens the Wafflebase consent page, even when you are already signed in.

1. Check the app's name, its website, and the host you return to. If the page warns that the app runs on your own computer, approve only if you just started the connection yourself.
2. Under **Workspace**, pick the one workspace the agent can see.
3. Under **Access**, keep **Read only** or choose **Read and write**. **Read and write** appears only when the app asks for it.
4. Click **Approve**, or **Deny** to refuse.

The agent now acts as you, in that workspace only, with your role in it. A read-only agent can search and read; when it tries to change something, it asks you to approve **Read and write** or to reconnect.

## Disconnect an agent

1. Open your account menu at the bottom of the sidebar and select **Account settings**.
2. Click **Connected apps**.
3. Find the app and click **Disconnect**.

The app loses access at once. Each app is listed with its workspace, its access, and when it was connected and last used. To change an agent's workspace or access, disconnect it and connect again.

## Related

- [Recipes for AI agents](/agents/recipes) for your first requests.
- [Permissions and safety](/agents/security) for what a connected agent can reach.
- [Use the MCP server](/developers/mcp) for API keys, the tool list, and self-hosting.
