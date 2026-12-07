# GuildControl MCP

<img src="https://raw.githubusercontent.com/j-256/guildcontrol/v3.0.2/assets/guildcontrol-icon.png" alt="GuildControl MCP" width="128">

[![Glama MCP score](https://glama.ai/mcp/servers/j-256/guildcontrol/badges/score.svg)](https://glama.ai/mcp/servers/j-256/guildcontrol)

Give your AI assistant 320 typed MCP tools to publish Discord messages, manage channels and roles, moderate members, and set up servers. The default setup starts with just tool search and documentation, then loads the tool your assistant selects. [Progressive discovery](docs/reference.md#tools) can reveal related tools together for a whole workflow. GuildControl runs locally through a bot you control and works with MCP hosts such as Claude Code and Codex.

**Explore GuildControl before installing a bot.** Browse the full tool catalog on [Glama](https://glama.ai/mcp/servers/j-256/guildcontrol/schema) to check whether GuildControl supports the task you have in mind. In the Inspector, run `demo_channel_visibility` to see who gains access when `#staff` inherits the Community category's permissions. Switch to **Staff archive** to compare. The sample runs offline. [Try the sample or connect your own server](docs/getting-started.md#try-the-sample-guild)

## What you can change

| Task | How it works |
| --- | --- |
| Post a release announcement | Allow posting only in `#announcements` on your release server. You approve each send in your app. [Send a first message](docs/getting-started.md#send-a-first-message) |
| Open a feedback forum | Choose the server, parent category, and forum name. Review the proposed forum settings in your app and approve the plan. [Create a channel](docs/reference.md#reviewed-additive-channel-creation) |
| Give a member a role | Review which guild and channel permissions the member would gain or lose. Confirm the exact member and role before GuildControl applies the change. [Assign or remove a role](docs/reference.md#reviewed-member-role-changes) |

You can also [inspect channel permissions](docs/reference.md#permission-explanations) and [catch up on selected conversations](docs/reference.md#caller-retained-multi-channel-message-catch-up). The [verified product tour](https://docs.guildcontrol.lasers.app/generated/contract-explorer.html#tour) walks through the tools and approvals before you install a bot.

## Quick start

**Verify the connection, then enable your first write.** You'll need Node.js 22.15 or newer, an app that can launch local MCP servers over stdio, and the **Manage Server** permission in the target Discord server.

1. In the [Discord Developer Portal](https://discord.com/developers/applications), create an application and bot or reuse a bot you control. Enable Guild Install and copy the Application ID. In Discord, enable Developer Mode and copy your Server ID. Keep the bot token in a protected secret source.
2. In an interactive terminal, run `npx guildctl`. Select the app you use and enter the two IDs. Review the **View Channel** permission requested by the `server-observer` preset. Confirm the server after installation and supply the token through the protected option you chose. This setup enables channel inventory and leaves message history and writes off.
3. Open the private activation guide printed by the command. Follow its instructions to connect GuildControl and reload your app. A token entered at the hidden setup prompt lasts only for setup. The guide explains how to supply the token securely when your app launches GuildControl again.

Replace `YOUR_GUILD_ID` with your Server ID and ask your assistant:

```text
Show me the channels in Discord server YOUR_GUILD_ID using GuildControl MCP. Do not make changes.
```

If your assistant lists channels from that server, your app has launched GuildControl with the credential and the bot has read Discord under your policy. Once connected, [enable plain-text sends in one channel](docs/getting-started.md#send-a-first-message) to publish your first message. If setup stops earlier, use the [getting-started guide](docs/getting-started.md) or go straight to [recovery](docs/getting-started.md#recovery-ladder).

## Safety model

Discord permissions set the outer limit. A local policy pins the bot's identity and narrows where it can act. One-to-one private messages require a separate, exact user allowlist. Use `guildctl config edit FILE` to edit selections locally and export a candidate for review. [Configuration editor](docs/reference.md#offline-configuration-workbench)

To send plain text with mentions suppressed, you approve the write in your app and GuildControl checks the destination against your policy. Destructive operations such as deleting a message, and administrative changes such as assigning a role, also require a fresh plan and signed interactive confirmation. GuildControl rechecks the plan before acting. If Discord may have accepted the change and its outcome is uncertain, the operator must reconcile it before retrying. [Safety and usability decisions](docs/safety-usability.md)

GuildControl keeps the bot token outside its policy and records operational evidence such as IDs, timestamps, and outcomes. It does not persist Discord message content. If you enable message reads, your app and model provider can receive the returned content under their own retention policies. [Privacy](PRIVACY.md) · [Security](SECURITY.md)

## Documentation

- [Documentation portal](https://docs.guildcontrol.lasers.app/) and [complete operator and tool reference](docs/reference.md)
- [Compatible apps and requirements](docs/limitations.md), [how GuildControl compares to other Discord MCP servers](docs/comparison.md), and [migration from another Discord MCP](docs/migration.md)
- [Setup support](SUPPORT.md), [contributor guide](CONTRIBUTING.md), and [release verification](docs/releasing.md)

GuildControl MCP is licensed under [AGPL-3.0-only](LICENSE). GuildControl is an independent project and is not affiliated with or endorsed by Discord Inc. Discord is used only to identify the platform that GuildControl connects to.
