# Contributing

GuildControl MCP accepts focused fixes, tests, documentation improvements, and capabilities that preserve its least-privilege and privacy boundaries. Start with an issue for a substantial feature or architectural change so its authority, Discord prerequisites, persistence, and failure semantics can be reviewed before implementation.

## Protect credentials and Discord data

Never include a bot token, webhook credential, invite code, Guild Template code, collector header, npm credential, GitHub token, or other bearer value in an issue, pull request, commit, test fixture, screenshot, recording, log, or diagnostic attachment. Rotate a credential immediately if it may have been exposed.

Do not publish Discord message content, attachment URLs, embeds, components, audit-log reasons, usernames, profile names, role names, channel names, topics, avatars, or private guild, channel, user, message, application, or webhook identifiers. Use obviously synthetic fixtures. Report vulnerabilities through a [private GitHub Security Advisory](https://github.com/j-256/guildcontrol/security/advisories/new), following [SECURITY.md](SECURITY.md).

## Development setup

Use Node.js 22 or newer and the checked-in npm lockfile:

```sh
npm run deps:locked
```

Production dependencies are intentionally small and exactly pinned. Explain any dependency addition, the authority it gains during installation or runtime, its registry and integrity evidence, and why a native platform capability is insufficient.

Dependabot updates are review candidates. Review upstream changes and registry integrity, then update the matching dependency versions or action commit in `scripts/check-release-metadata.mjs` alongside the package lockfile or workflow. Keep the MCP SDK client and server on the same reviewed version; Dependabot groups their updates. A metadata rejection preserves the reviewed dependency boundary and must not be bypassed. When an update changes MCPB bytes, follow the [candidate version preparation procedure](docs/releasing.md#prepare-a-version) before integration so the new artifact has its own version and digest.

Keep the stdio transport, fixed-origin Discord client, policy, domain services, reviewed execution, durable coordination, activity evidence, Gateway, observability, and MCP adapter separate. Do not introduce a generic raw Discord request tool, caller-selected API origin, ambient policy fallback, shared bot custody, or automatic retry around a possible mutation.

## Designing a capability

A Discord capability proposal should identify:

- The official Discord route or Gateway event and the exact response evidence it provides
- The narrowest toolset, capability gate, exact scope, Discord permission, and privileged intent it requires
- Which Discord values are transient, returned, omitted, hashed, or persisted
- Whether the operation is read-only, additive, reversible, destructive, asynchronous, or ambiguous after transport failure
- The plan, approval, freshness, coordination, one-shot reservation, pending evidence, mutation, readback, and quarantine behavior required for every write
- How unknown fields, incomplete permission evidence, rate limits, process restarts, and concurrent external changes fail closed

Names are never substitutes for exact IDs. One safety gate is never a reason to remove another. A thin wrapper is not sufficient when Discord's real prerequisite, such as a healthy voice connection, carries its own protocol and privacy surface.

## Verification

Run the complete non-container gate before requesting review:

```sh
npm run metadata:check
npm run config:schema:check
npm run typecheck
npm test
npm run test:coverage
npm run build
npm run pack:verify
npm run mcpb:verify
npm run security:check
```

Run `npm run mcpb:verify` when changing runtime, package, dependency, privacy, catalog, bundle, release, or Registry behavior. Run `npm run container:verify` and `npm run container:index:verify` when changing container, package, release, runtime, dependency, or Registry behavior. Default tests must use injected transports and must not contact Discord.

The documentation portal keeps its build dependencies outside the published server package. For a portal or canonical documentation change, install both lockfiles, build the server contract used by the generator, install the pinned browser once, and run the complete portal verifier:

```sh
npm run deps:locked
npm --prefix site run deps:locked
npm run build
npm --prefix site run browser:install
npm --prefix site run security:check
npm --prefix site run verify
```

Follow the [maintainer audit's selection criteria](https://github.com/j-256/guildcontrol/blob/main/maintainers/comparison-audit.md#maintenance-rule) before adding a direct competitor. Record the exact release, evidence, and migration coverage. Update the [connector comparison](docs/comparison.md) when a finding changes an operator decision.

Run `npm --prefix site run test:evidence-links` after changing the audit, guide, or citations. Scheduled CI and manual CI verification check direct competitors' releases and supporting sources. Changes to other Registry matches produce discovery notices and require no routine update. Pull requests check the recorded inventory, scores, and migration coverage offline.

Live probes are exceptional, explicit, read-only by default, and limited to a bot and guild controlled by the person running them. Do not fetch message content unless the exact probe and review require it. Never attach raw live output to a public report; summarize fixed error categories and privacy-safe counts instead.

### Test against a Discord sandbox

Use a sandbox guild you control and a dedicated guild text channel. Provide `DISCORD_BOT_TOKEN` through the environment. Keep the token and IDs out of Git and public logs. Replace each placeholder with the exact decimal ID.

```sh
export GC_SANDBOX_APPLICATION_ID='<application-id>'
export GC_SANDBOX_BOT_ID='<bot-user-id>'
export GC_SANDBOX_GUILD_ID='<sandbox-guild-id>'
export GC_SANDBOX_CHANNEL_ID='<sandbox-text-channel-id>'
npm run test:live
```

The default live test needs View Channel. It builds the server, negotiates MCP over stdio, compares the catalog and write annotations with the selected policy, verifies the application and bot, checks channel access and role inventory, and confirms that an out-of-scope request fails. It reads no messages.

Each live command creates a temporary policy for the pinned guild and channel. Installed policies are unchanged. The test reports distinct tools with validated results and lists signed refusals separately. The same tool can appear in several runs. Run commands sequentially to limit Discord throttling. The suite spaces reviews across channel inventory rate limits. A rate-limited read can wait for Discord's retry interval. No test automatically repeats a write or signed request.

#### Exercise admin tools without changing Discord

Use a dedicated sandbox bot with Administrator for these opt-in checks. The bot must be able to access the tested features, including the member directory. Some application-level reads describe the shared application. The tests do not change the application or grant the bot any permissions.

| Command | What it verifies |
| --- | --- |
| `npm run test:live:admin` | Guild and bot metadata, audit logs, member lookup, permissions, thread and webhook inventories, sticker catalog, Gateway readiness, and local previews. The harness rejects write calls. |
| `npm run test:live:review` | Real plans for channels, roles, scaffolds, blueprints, invites, guild settings, commands, messages, a synthetic local attachment, and other admin workflows. The client declines each signed confirmation and checks that the isolated activity log and invite output directory are empty. |

Neither command reads message content. Gateway events and selected Discord metadata can pass through the test process. Treat all Discord strings as untrusted. Refusals exercise the approval boundary and do not establish successful mutation or recovery.

If preflight detects unknown permissions on the default role or unrecognized channel fields, the affected Community, guild feature, thread discovery and channel clone checks require specific evidence errors. The report excludes these tools from successful coverage. A different error or unexpected success fails the run.

#### Send, edit, react, and clean up

Run `npm run test:live:write-message-content` from an interactive terminal only when you authorize a visible post in that channel. The bot needs View Channel, Read Message History, Send Messages, and Add Reactions. The test prints the new message ID, verifies the bot's synthetic post and edit by exact ID, checks both activity records for each write, and adds, verifies, and removes its own reaction. It then displays a fresh signed plan for permanent deletion of that one message. Review the plan and message ID. Type `y` or `yes` to confirm deletion. Press Enter or give any other answer to decline. A passing run requires verified absence. Real writes retain normal content-free activity and coordination records.

To exercise reversible writes on a retained test post, run `GC_SANDBOX_MESSAGE_ID='<message-id>' npm run test:live:react-message-content`. It reads the exact bot fixture, adds and verifies a reaction, removes it, and checks the post again. It cannot send, edit, or delete messages.

After a confirmed send, an edit or audit failure still triggers a fresh check of that exact post before offering cleanup. If a run stops or you decline deletion, inspect the exact message before starting another run. A new write run sends another post. Run the cleanup command printed immediately after the confirmed send. It includes only the exact sandbox IDs. Keep the original bot credential available through the same protected source. If you have already exported the target settings, the shorter form also works.

```sh
GC_SANDBOX_MESSAGE_ID='<message-id>' npm run test:live:cleanup-message-content
```

Cleanup reads only the selected message. It requires an unpinned, unmodified test marker from the pinned bot without reactions, attachments, embeds, components, replies to other messages, or mentions. An uncertain write requires independent inspection before further action. Never share the transient confirmation text or redirect it into logs.

## Pull requests

Keep each pull request to one logical change, add regression coverage, update every affected public contract, and complete the pull-request checklist. Use Conventional Commit subjects where practical. Contributions are accepted under the repository's [AGPL-3.0-only license](LICENSE).
