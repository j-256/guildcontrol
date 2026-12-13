# Migrate from another Discord MCP

Use GuildControl's migration planner to find out which tasks you can carry over from another Discord MCP server. Generate the plan offline before connecting a bot or changing your configuration. It covers the audited release. Check private patches and the tasks you actually use separately.

## Supported source releases

Find the MCP server and version you're migrating **from** in the catalog bundled with your installed GuildControl package.

```bash
guildctl migrate list
```

Copy the exact `product@version` ID. If your release is missing, a plan for a nearby version may describe different tools or behavior. Use `--json` to inspect the catalog's source evidence and limitations.

## Generate the exact plan

Replace the example ID with the one you copied from the catalog.

```bash
guildctl migrate plan cappyeo@0.34.1
```

Find a tool you use in the report. Its entry describes the task it performs, the GuildControl tools that cover it, and any changes to inputs, permissions, approval, or recovery. Add `--json` for a machine-readable report.

If you're unsure which tools your scripts mention, `guildctl migrate usage` can check credential-free files you select. A match tells you where a name appears. You'll still need to check whether the script runs that code. [Inspect selected source references](source-usage-migration.md)

## Open the private interactive guide

For a searchable checklist with copyable commands, save the same plan as HTML. Choose a new filename in a private directory you control.

```bash
guildctl migrate plan cappyeo@0.34.1 --html ./cappyeo-migration.html
```

Open the file locally and filter by the tasks you use. The guide works offline and keeps checklist progress only while the page is open. The exporter creates the file with owner-only permissions and refuses to overwrite an existing file.

## Read the dispositions correctly

Each task has one status. Use it to decide what to do before switching.

| Status in the plan | What to do |
| --- | --- |
| `supported` | Use the named GuildControl tools. Build the request with their documented inputs and verify your bot has access. |
| `review-required` | Read the qualification for the task. An immediate write may become a plan you approve, or only some input fields may carry over. |
| `intentionally-excluded` | Keep the existing workflow if you depend on it, or choose a replacement before retiring the old server. |

For example, if you used Cappyeo's bulk role grant, the GuildControl plan names the tools to review a role change for an exact set of members, approve it, and check each result. If you also use Cappyeo's grouped edits with selective restore, keep that workflow separately. The role tools cover the grant only. [Bulk member-role changes](reference.md#reviewed-bulk-member-role-changes) · [Compare Discord MCP servers](comparison.md)

## Follow the staged path

Use the commands emitted by **your** plan. Replace placeholders such as `GUILD_ID` and `CHANNEL_ID` with the targets you've chosen.

1. **Check the installed tools.** Run `guildctl catalog --check` to verify the target tool catalog before setup.
2. **Create a read-only baseline.** In a private directory, run the plan's `setup --preset` command. Reference the bot token through the configured secret source.
3. **Enable the tasks you need.** Review each proposed change with `recipe plan`. Use its fresh digest for `recipe apply`. For a task without a named recipe, review the exact capability and scope in the [configuration workbench](reference.md#offline-configuration-workbench).
4. **Connect your app or agent harness.** Generate its configuration with the plan's `host` command. For a supported JSON configuration, run `host apply` and review the plan before confirming. Otherwise merge the generated GuildControl entry manually.
5. **Verify the connection.** Run offline `doctor`, online `doctor`, then `smoke`. Reload your app and make one read-only request from it. [Verify your first read](getting-started.md)
6. **Retire the old server.** Check every task you rely on, including any workflow you decided to keep elsewhere. Once those checks pass, disable the old server and separately revoke credentials you no longer need.

## Privacy and custody

The planner reads no source file, bot token, host settings, or Discord data. It uses the bundled release evidence and tool catalog. It cannot rewrite prompts or arguments, import the old policy, or grant the new bot permissions. The online checks during setup are a separate step. [Migration planner reference](reference.md#release-exact-migration-planning)

## Troubleshooting

| If you see this | What to do |
| --- | --- |
| Source ID rejected | Copy the full ID from `guildctl migrate list` and confirm it matches your installed source release. |
| HTML file already exists | Choose another output filename. |
| Plan reports a missing target tool | Run `guildctl catalog --check --json` and reinstall a consistent package release before proceeding. |
| Setup, Discord access, or the first read fails | Follow the [recovery ladder](getting-started.md#recovery-ladder) for the failing step. |
