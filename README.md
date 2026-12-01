# GuildControl MCP

<img src="https://raw.githubusercontent.com/j-256/guildcontrol/v2.4.0/assets/guildcontrol-icon.png" alt="GuildControl MCP" width="128">

GuildControl connects your MCP host to Discord through a bot you own. Ask your assistant which channels the bot can see, why a role can post in a channel, or what would change if you assigned a member a role. The connector runs locally over stdio. You choose the servers, channels, and operations it can use.

## Quick start

**List the channels your bot can see in one server.** You'll need Node.js 22.15 or newer, a local stdio MCP host such as Claude Code or Codex, and the **Manage Server** permission in the target Discord server.

1. Create an application and bot in the [Discord Developer Portal](https://discord.com/developers/applications). Enable Guild Install and copy the Application ID. In Discord, enable Developer Mode and copy your Server ID. Keep the bot token in a protected secret source.
2. In an interactive terminal, run `npx guildctl`. Choose your host and enter the two IDs. Review the **View Channel** permission requested by the `server-observer` preset. Confirm the server after installation and supply the token through the protected option you chose. This setup enables channel inventory and leaves message history and writes off.
3. Open the private activation guide printed by the command, follow the instructions for your host, and reload it. A token entered at the hidden setup prompt lasts only for setup. The guide explains how to supply it to the host for future launches.

Replace `YOUR_GUILD_ID` with your Server ID and ask your assistant:

```text
Show me the channels in Discord server YOUR_GUILD_ID using GuildControl MCP. Do not make changes.
```

A channel list from that server confirms your host can launch GuildControl, supply the credential, and read Discord under your policy. If setup stops earlier, use the [getting-started guide](docs/getting-started.md) or go straight to [recovery](docs/getting-started.md#recovery-ladder).

## What you can do next

| Task | Where to start |
| --- | --- |
| Find out why a role can or cannot post | Inspect its effective permissions in one channel. [Permission explanations](docs/reference.md#permission-explanations) |
| Catch up on a conversation | Choose `channel-reader` for specific channels. The caller keeps the cursor for the next read. [Channel catch-up](docs/reference.md#caller-retained-multi-channel-message-catch-up) |
| Send an announcement | Enable `message-channel` for the destination and review the host's write approval. [First plain-text send](docs/getting-started.md#send-a-first-message) |
| Review a member-role change | Inspect the exact member, role, and permission impact before confirming. [Member-role changes](docs/reference.md#reviewed-member-role-changes) |

The [verified product tour](https://docs.guildcontrol.lasers.app/generated/contract-explorer.html#tour) lets you explore the tools and approval steps before creating a bot.

## Safety model

Discord permissions set the outer limit. A local policy pins the bot's identity and narrows where it can act. One-to-one private messages require a separate, exact user allowlist.

A plain-text send with mentions suppressed requires host write approval and an allowed destination. Destructive operations such as deleting a message, and administrative changes such as assigning a role, also require a fresh plan and signed interactive confirmation. GuildControl rechecks the plan before acting. If Discord may have accepted the change and its outcome is uncertain, the operator must reconcile it before retrying. [Safety and usability decisions](docs/safety-usability.md)

GuildControl keeps the bot token outside its policy and records operational evidence such as IDs, timestamps, and outcomes. It does not persist Discord message content. If you enable message reads, your host and model provider can receive the returned content under their own retention policies. [Privacy](PRIVACY.md) · [Security](SECURITY.md)

## Documentation

- [Documentation portal](https://docs.guildcontrol.lasers.app/) and [complete operator and tool reference](docs/reference.md)
- [Fit and host compatibility](docs/limitations.md), [field comparison](docs/comparison.md), and [migration from another Discord MCP](docs/migration.md)
- [Setup support](SUPPORT.md), [contributor guide](CONTRIBUTING.md), and [release verification](docs/releasing.md)

GuildControl MCP is licensed under [AGPL-3.0-only](LICENSE). GuildControl is an independent project and is not affiliated with or endorsed by Discord Inc. Discord is used only to identify the platform that GuildControl connects to.
