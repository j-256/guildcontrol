# Getting started: first verified Discord read

Use this guide to list the channels your bot can see in one Discord server. Guided setup is read-only and gives you a private set of instructions for your MCP host. If you're replacing an existing connector, start with the [migration guide](migration.md). For host support and token custody, see [product boundaries and host compatibility](limitations.md).

## Try the sample guild

Open [GuildControl on Glama](https://glama.ai/mcp/servers/j-256/guildcontrol) in the Inspector with the environment fields empty. In **Tools**, select `demo_channel_visibility` and run it with `{}`. In the sample, syncing `#staff` to **Community** lets members with only `@everyone` see the channel. Staff retain access. Choose **Staff archive** to see which rule keeps the channel private, or switch the channel to `#welcome` to see who would lose access.

To run the same preview locally, launch `guildctl catalog --demo` in a stdio MCP host. Every production tool is listed with its schema and approval annotations. For an example of reviewed server setup, inspect `list_channels`, then `plan_guild_scaffold`, `execute_guild_scaffold`, and `verify_guild_scaffold`. They show how to inventory a server, review proposed roles and channels, approve creation, and check the result. Only the sample executes in the Inspector. Launch `guildctl catalog` to inspect the complete production contract. To inspect your own Discord server, follow the setup below. For a live move preview, see [reviewed channel move and destination permission sync](reference.md#reviewed-channel-move-and-destination-permission-sync).

## Before you begin

- Install Node.js 22.15 or newer and choose a local stdio MCP host. You'll need **Manage Server** in the Discord server where you want to install the bot.
- In the [Discord Developer Portal](https://discord.com/developers/applications), create an application and bot or reuse a bot you control. Enable Guild Install and copy the Application ID. Keep Public Bot disabled if only you should install it. The recommended preset needs no privileged intents.
- Obtain the bot token and keep it in a protected secret source. Enable Developer Mode in the Discord client and copy the target Server ID. Setup discovers the bot user ID for you.

## Fast path: let `guildctl` carry the setup state

In an interactive terminal, run:

```sh
npx guildctl
```

1. Choose your host, then enter the Application ID and Server ID. Review the installation link for the `server-observer` preset. It requests **View Channel** for the selected server. Cancel if Discord shows another server or asks for Administrator.
2. Install the bot. Check the displayed Server ID and type `y` to confirm installation or press Enter to cancel. Choose a protected credential source. GuildControl verifies the application, bot, and installation, creates the read-only policy, and tests a real child MCP server over stdio.
3. Open the private activation guide at the path printed in the terminal. Follow the instructions for the selected host, including credential delivery, then reload the host. A hidden prompt supplies the token only for setup and its smoke test. Your host needs its own sensitive input, protected environment, or supported token file for later launches.

### Complete the first read

New guided setup policies use the focused tool surface. Search for the outcome with `discover_discord_tools`, then search for the exact returned tool name and refresh the host tool list if requested. [Tool surfaces and host compatibility](reference.md#tools)

In your MCP host, replace the placeholder with your Server ID:

```text
Show me the channels in Discord server YOUR_GUILD_ID using GuildControl MCP. Do not make changes.
```

Look for a result from `list_channels` for that server. It lists the channels visible under the bot's Discord permissions and your local policy. This confirms the host delivered the credential, loaded the policy, and completed a Discord read. Keep the token in the host's protected source and clear any temporary terminal copy after activation.

**If the setup was interrupted**, rerun the interactive command. An existing policy that exactly matches onboarding can be reverified without repeating the installation. If GuildControl reports drift, review the existing policy or choose a separate private path. See the [recovery ladder](#recovery-ladder).

**If the read succeeded**, setup is complete. Continue to [send a first message](#send-a-first-message) only if you want write access. Use [manual setup](#manual-setup) to inspect each step or choose message-history access.

## Manual setup

### 1. Choose a preset

| Preset | Use it for | Discord grant | Privileged intent |
| --- | --- | --- | --- |
| `server-observer` | Channel and role inventory, permission diagnostics, and connector health | View Channel | None |
| `channel-reader` | Inventory plus bounded message history and search in selected channels | View Channel and Read Message History | Enable Message Content for message content and native search |

Use the application and Server ID from [Before you begin](#before-you-begin). If you want to inspect the tools before installation, run `npx --yes guildctl@3.0.6 catalog --check --json` or open the [credential-free product tour](https://docs.guildcontrol.lasers.app/generated/contract-explorer.html#tour).

### 2. Generate the installation link

```sh
npx --yes guildctl@3.0.6 preset install server-observer \
  --application-id YOUR_APPLICATION_ID \
  --guild-id YOUR_GUILD_ID
```

Substitute `channel-reader` if you selected it. This offline command prints a server-specific Discord authorization URL and the setup commands for the chosen preset. On PowerShell, enter multiline shell examples as a single line, omitting the trailing backslashes.

### 3. Install the reviewed grant

Open the printed URL. Check the selected server and each permission against your preset, then install the bot. Channel and category overrides can further restrict what the bot sees.

### 4. Supply the credential

Use a protected launcher that supplies `DISCORD_BOT_TOKEN`, or enter the token at a masked terminal prompt. In Bash:

```sh
export DISCORD_BOT_TOKEN
read -r -s -p 'Discord bot token: ' DISCORD_BOT_TOKEN
printf '\n'
```

In PowerShell 7.1 or newer:

```powershell
$env:DISCORD_BOT_TOKEN = Read-Host "Discord bot token" -MaskInput
```

For a file-backed deployment, unset any ambient `DISCORD_BOT_TOKEN`, pass `--token-file /absolute/protected/path` to setup, and use a generated host adapter. The MCPB import uses its host's sensitive token prompt. See the [credential file requirements](reference.md#credential-delivery).

### 5. Create the policy

Run the printed setup command from a private directory you own. On macOS or Linux, create one with `mkdir -m 700 guildcontrol-local`, then `cd guildcontrol-local`. The examples use `./guildcontrol.json` there. On macOS or Linux, the resolved directory must belong to your user and exclude group and world writes. An explicit policy path may pass through symlinked directories. Credential files and private state have their own path checks.

```sh
npx --yes guildctl@3.0.6 setup --npx --config ./guildcontrol.json \
  --preset server-observer --guild-id YOUR_GUILD_ID
```

For `channel-reader`, substitute the preset and supply at least one exact `--channel-id YOUR_CHANNEL_ID`. Setup verifies the bot and application, compares the installed servers with the configured scope, writes the non-secret policy, and prints a version-pinned launch command. Review any warning about installations outside your scope.

### 6. Check readiness

Once setup reports `ready`, continue to the host. If it reports a failure or warning, use the [recovery ladder](#recovery-ladder) to check the affected layer.

### 7. Connect the MCP host

**MCPB import.** For a compatible host and an environment-backed policy, import `guildcontrol-3.0.6.mcpb` from the [GitHub release](https://github.com/j-256/guildcontrol/releases/tag/v3.0.6) or MCP Registry. Select the policy and enter your bot token in the sensitive prompt. The bundle supports macOS, Windows, and Linux with Node.js 22.15 through 26. See the [release runbook](releasing.md) for artifact verification.

**Generated adapter.** For Claude Code, Codex, Cursor, VS Code, Gemini CLI, or a common MCP JSON host, generate the private guide:

```sh
npx --yes guildctl@3.0.6 host --npx --config ./guildcontrol.json --html ./guildcontrol-host-activation.html
```

Use the exact command, arguments, credential reference, and approval settings for your host. Keep the guide private because it contains local paths and Discord IDs. Merge the generated TOML table manually for Codex. An existing compatible pinned Codex launcher has a separate [reviewed update workflow](reference.md#reviewed-codex-launcher-updates). For supported static JSON files, run `host apply` with the exact destination. Review the plan and type `y` to install. For automation, run `host plan` first and pass its digest and server name to `host apply`. Use `--inspect-host-file` to check the installed records. [Reviewed host installation](reference.md#reviewed-host-configuration-installation)

Reload your host and [complete the first read](#complete-the-first-read). If you entered a temporary terminal credential, clear it once the host has its own protected source. Use `unset DISCORD_BOT_TOKEN` in Bash or `Remove-Item Env:DISCORD_BOT_TOKEN` in PowerShell.

### Review server setup

To check a server after installation, enable `capabilities.guildSecurityAudit` in your policy, include the guild in `readScope.guildIds` and `scopes.guildSecurityGuildIds`, and select the `permissions` toolset. Ask your MCP host to run `audit_guild_security` with that guild ID. Its `setupReview` shows the moderator 2FA requirement and directs you to the Rules Screening agreement and Server Guide preview in Discord. [Setup review results](reference.md#server-setup-review) and [operator controls](reference.md#server-administration-controls).

## Recovery ladder

Use the row for the first step that failed. Substitute the policy path printed by onboarding for `./guildcontrol.json` if you used guided setup. These diagnostics perform local checks or reads.

| Symptom | Check | What to do with the result |
| --- | --- | --- |
| Policy rejected | `npx --yes guildctl@3.0.6 config validate ./guildcontrol.json` | Correct the reported field or path. For creation, check ownership and permissions on the resolved directory. |
| Credential unavailable | `npx --yes guildctl@3.0.6 doctor --config ./guildcontrol.json` | Supply the exact variable or protected file named by the policy to the process that launches GuildControl. |
| Wrong bot, missing server, or missing intent | `npx --yes guildctl@3.0.6 doctor --config ./guildcontrol.json --online` | Check the Application ID, installation, and preset grant. For a missing channel, inspect its role and channel overrides. |
| Host reports an initialization failure | `npx --yes guildctl@3.0.6 smoke --config ./guildcontrol.json` | This launches the child server and checks MCP discovery and status. If it passes, check the host's credential delivery, stdio command, arguments, and startup timeout. A source checkout launches `node dist/bin.js serve --config FILE`. |
| Installed host entry differs from the guide | For a static JSON adapter, run the guide's `--inspect-host-file` command. For Codex, compare its TOML table. | Correct the reported differences, reload the host, and try the channel list again. [Host drift inspection](reference.md#host-configuration-drift-inspection) |
| Connected but an expected tool is missing | Inspect the selected toolsets and `tools.surface` with `config show`. | Confirm the policy enables the intended capability and target. [Tool discovery](reference.md#tools) |

Doctor exits 0 for a clean report, 1 for warnings, and 2 for failures. Use `--verbose` to see each check. For help reporting a failure without exposing credentials, identifiers, or logs, see [support](../SUPPORT.md).

## Send a first message

After a successful read, choose one destination channel. Check the required Discord permissions with `npx --yes guildctl@3.0.6 recipe show message-channel`. Run this command against the same policy your host loaded:

```sh
npx --yes guildctl@3.0.6 recipe enable message-channel ./guildcontrol.json \
  --channel-id YOUR_CHANNEL_ID
```

Review the proposed permissions and scope, then type `y` to apply the local change or press Enter to cancel. Set your host to require approval for writes, reload it, and ask:

```text
Send this exact plain-text message to Discord channel YOUR_CHANNEL_ID: Deployment finished successfully. Do not mention anyone.
```

Review the destination and text when the host asks for write approval. GuildControl checks the allowed destination, suppresses mentions by default, and verifies the returned message. This send with no notifications needs no separate signed confirmation. Destructive deletion and administrative changes require a fresh plan, signed confirmation, and a final check before execution. [Safe message interactions](reference.md#safe-message-interactions)

For other workflows, go directly to [channel catch-up](reference.md#caller-retained-multi-channel-message-catch-up), [conversation recall](reference.md#search), [exact attachment reads](reference.md#native-exact-message-attachment-reads), or [managed request Buttons](reference.md#managed-request-buttons). The [operator CLI reference](reference.md#operator-cli) covers unattended onboarding, host detection, recipes, and diagnostics.

## Optional host task skills

Install the versioned [host task guidance](host-task-guidance.md) for deliberate channel digests and moderation review when your host supports skills. The host owns reasoning; the connector supplies scoped reads and reviewed plans. Skills grant no authority and stop before execution.
