# How GuildControl compares to other Discord MCP servers

Choose GuildControl when you want your AI assistant to manage a Discord server through a bot you own, and you want to see what a change will do before you approve it. You set the channels where the bot can act and the changes it can make. For the writes below, GuildControl checks the result against what you approved.

## Choose a local or hosted connection

With GuildControl, you run a bot you control and can allow your assistant to post only in one server's `#announcements` channel. If you prefer to add a hosted MCP URL and sign in with Discord, Bond for Discord 1.97.0 offers that setup. Bond documents that each connection covers every server where you can act through Bond and that it checks your permissions on each call. [GuildControl setup](getting-started.md) · [Bond Registry entry](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.Nirlep5252%2Fbond-discord-mcp/versions/1.97.0) · [Bond sign-in and access](https://github.com/Nirlep5252/bond-discord-mcp/blob/32c19491986506200a9654f174843454a8a1f896/README.md#what-you-approve-at-sign-in)

## Move a channel into a staff category

GuildControl and Cappyeo 0.32.0 can both move a channel and apply the destination category's permissions in one request. With GuildControl, you first choose whether to keep the channel's existing permissions or adopt the staff category's. If you adopt them, the plan shows which role and member permissions will change and checks that the bot can still manage the channel afterward. After a move with permission sync, GuildControl reads back both the channel and category to verify the permissions match. [Move and sync permissions](reference.md#reviewed-channel-move-and-destination-permission-sync) · [Move and keep permissions](reference.md#reviewed-exact-relative-channel-placement) · [Cappyeo channel modifier](https://github.com/cappyeo/discord-mcp/blob/v0.32.0/packages/mcp-core/src/tools/channels/modify.ts)

When one role needs an exception, GuildControl can place an existing text channel beside an exact anchor and change one role's viewing or posting overwrite in a single review. A deny runs before placement. An allow waits for verified placement. The review shows the state between writes, which may persist if execution stops. Cappyeo 0.34.1 accepts a wider set of channel, role, position and overwrite edits in a single plan. [GuildControl change sets](reference.md#reviewed-existing-guild-change-sets) · [Cappyeo 0.34.1 planner](https://github.com/cappyeo/discord-mcp/blob/v0.34.1/packages/mcp-core/src/tools/guild/change_plan.ts)

For several category moves, [OrygnsCode 2.5.0](https://github.com/OrygnsCode/discord-mcp/blob/v2.5.0/src/tools/structure.ts#L392-L464) accepts one batch and moves channels individually before setting their order. Its [confirmation check](https://github.com/OrygnsCode/discord-mcp/blob/v2.5.0/src/tools/moveGate.ts) flags moves that expose a hidden channel or grant moderator powers. If a batch stops partway through, check each channel's parent, order, and permissions before retrying. GuildControl reviews [one move at a time](reference.md#reviewed-channel-move-and-destination-permission-sync).

If you need to archive a channel and keep its messages, [OrygnsCode 2.5.0](https://github.com/OrygnsCode/discord-mcp/blob/v2.5.0/src/tools/manage.ts#L400-L576) can preview the move, create a hidden archive category when needed, and record the channel's former position and permissions for undo. An existing archive category applies its own permissions and may leave the channel visible. GuildControl can [review and verify a move](reference.md#reviewed-channel-move-and-destination-permission-sync) into an existing archive category with permission sync. To restore the channel, review a separate change.

## Recover a deleted channel

[OrygnsCode 2.5.0](https://github.com/OrygnsCode/discord-mcp/blob/v2.5.0/src/tools/backups.ts#L159-L305) can recreate a channel from a local server backup. The replacement has a new ID and the messages are lost. Before you restore, check which newer channels the preview would delete. Keep an independent copy if you need one. [Automatic backups](https://github.com/OrygnsCode/discord-mcp/blob/v2.5.0/src/backup/make.ts#L71-L92) can be disabled or fail without stopping the restore.

GuildControl asks you to [verify a capture for the exact channel or acknowledge proceeding without one](reference.md#reviewed-exact-channel-retirement) before deletion. You keep the [structural blueprint](reference.md#caller-retained-declarative-guild-blueprints) and review any reconstruction separately. GuildControl cannot apply another connector's backup or restore message history.

## Feature comparison

The table compares GuildControl from this source revision with two general-purpose Discord MCP servers. **Lead** means the audit found the strongest public evidence for that particular outcome among the releases it scored.

**Covered** means the release demonstrates the outcome. **Partial** means it demonstrates part of it. **Unverified** means the audit found insufficient evidence. [Full matrix and scoring criteria](https://github.com/j-256/guildcontrol/blob/main/maintainers/comparison-audit.md#head-to-head-matrix)

| What you want to do | GuildControl MCP | [Cappyeo 0.34.1](https://github.com/cappyeo/discord-mcp/tree/v0.34.1) | [PaSympa 2.8.0](https://github.com/PaSympa/discord-mcp/tree/v2.8.0) |
| --- | --- | --- | --- |
| Review a destructive change against the exact targets and their permissions before it runs <!-- Destructive and administrative safeguards --> | **Lead** | Partial | Partial |
| Move a channel and verify whose permissions change when it adopts the destination category's rules <!-- Reviewed parent-category permission synchronization --> | **Lead** | Partial | Partial |
| Publish a message with deliberate mentions and protection against duplicate sends <!-- Safe message writes, mentions, and duplicate prevention --> | **Lead** | Partial | Partial |
| Publish a reviewed Components V2 message from a typed template <!-- Typed local Components V2 template authoring and reviewed publication --> | **Lead** | Covered | Unverified |
| Verify which published button produced a private request before acting on it <!-- Authenticated request-button publication and private ingress --> | **Lead** | Partial | Unverified |
| Find a half-remembered conversation and verify the result against fresh context <!-- Live vague-memory conversation recall with fresh context --> | **Lead** | Partial | Partial |
| Catch up across several channels and keep the continuation point yourself <!-- Caller-retained multi-channel message catch-up with loss-resistant coverage --> | **Lead** | Partial | Partial |
| Check which servers the bot actually joined against the ones you authorized <!-- Complete privacy-safe bot-installation drift detection --> | **Lead** | Partial | Partial |
| Prepare recovery for a specific role or channel before deleting it <!-- Target-bound recovery preparation before irreversible retirement --> | **Lead** | Unverified | Unverified |
| Resolve an uncertain write after a restart without blindly repeating it <!-- Ambiguous failure handling and restart-safe recovery --> | **Lead** | Covered | Partial |
| Audit changes without keeping message content in the activity log <!-- Content-free audit and privacy-safe observability --> | **Lead** | Covered | Unverified |
| Inspect reproducible release artifacts and verify where they came from <!-- Reproducible distribution and supply-chain evidence --> | **Lead** | Covered | Covered |
| Plan a migration against the exact release you're leaving <!-- Release-exact migration and safe switching ergonomics --> | **Lead** | Partial | Unverified |
| Set up the server, diagnose access, and complete a first read <!-- Setup, diagnostics, and read-only first success --> | Covered (TODO: generate DeepSeek Harness setup) | Covered | Partial |

<details>
<summary>More features, from bot setup to Discord interactions</summary>

| What you want to do | GuildControl MCP | [Cappyeo 0.34.1](https://github.com/cappyeo/discord-mcp/tree/v0.34.1) | [PaSympa 2.8.0](https://github.com/PaSympa/discord-mcp/tree/v2.8.0) |
| --- | --- | --- | --- |
| Check a tool's setup requirements before testing live access <!-- Complete machine-readable setup requirements and live-readiness boundary --> | **Lead** | Covered | Partial |
| Verify the bot and application identity while keeping the bot credential private <!-- Credential custody and pinned application identity --> | **Lead** | Covered | Partial |
| See what authorizes each stage of a write against its exact target <!-- Transparent access lifecycle and target-bound authorization --> | **Lead** | Covered | Partial |
| Configure write access for just the targets a task requires <!-- Least-privilege authority with usable exact-scope authoring --> | **Lead** | Partial | Partial |
| Review a high-impact write against fresh Discord state before approving <!-- Intent-first guarded writes and fresh review for high-impact mutations --> | **Lead** | Partial | Partial |
| Place a channel above or below an exact neighbor while preserving permissions <!-- Deterministic channel placement and safe reparenting --> | **Lead** | Partial | Partial |
| Read Discord data while minimizing what is returned and retained <!-- Privacy-minimized reads and non-persistence --> | **Lead** | Partial | Partial |
| Coordinate work through directed notes tied to exact Discord messages <!-- Human-visible exact-message and directed-note coordination with bounded inspection --> | **Lead** | Partial | Partial |
| Verify that a Discord Activity session belongs to your application <!-- Application-owned Activity session verification --> | **Lead** | Covered | Unverified |
| Check soundboard playback permissions and guard against accidental replay <!-- Guarded soundboard playback with exact readiness and replay safety --> | **Lead** | Covered | Unverified |
| Respond to native Discord interactions while keeping the response token private <!-- Token-private native Interaction response lifecycle --> | **Lead** | Partial | Unverified |
| Review your app's MCP configuration, detect drift, and recover an earlier configuration <!-- Optional host discovery plus reviewed configuration installation, drift inspection, and recovery --> | **Lead** | Partial | Unverified |
| Inspect which tools and operations an exact release provides <!-- Capability breadth and release-exact contract inspection --> | Covered (TODO: extend file publishing) | Covered | Covered |
| Find the tools, resources, and review steps for a task <!-- MCP-native outcome discovery, resources, prompts, and intent-first review UX --> | Covered (TODO: test full-sentence multilingual requests) | Covered | Partial |
| Observe real-time events with privacy controls <!-- Optional real-time behavior with privacy bounds --> | Covered (TODO: test coverage after a disconnect) | Covered | Partial |
| Search the documentation and check its claims against the released tools <!-- Searchable, verifiable, privacy-preserving documentation --> | Covered (TODO: test offline lookup of permissions and recovery) | Covered | Covered |
| Inspect automated checks for the product, packages, security, and documentation <!-- Automated product, security, package, and documentation verification --> | Covered (TODO: compare which failures package checks catch) | Covered | Partial |

</details>

## Publish an announcement

Suppose you're posting release notes with a diagram and a PDF. Select the diagram as the embed's main image and attach the PDF alongside it. GuildControl shows the destination, embed position, and local filenames together for approval. It sends one message and checks that both Discord observations associate the image with the selected upload. Forum opening posts also support local files. [Announcement attachments](reference.md#reviewed-local-file-attachment-messages) · [Forum posts](reference.md#reviewed-forum-posts)

[PaSympa 2.8.0](https://github.com/PaSympa/discord-mcp/blob/v2.8.0/src/attachments.ts) can combine a diagram generated in memory with a PDF on disk. The files share a limit of just under 1 MiB per call. To allow local paths, [choose the folders the connector can read](https://github.com/PaSympa/discord-mcp/blob/v2.8.0/src/uploads.ts) with `DISCORD_UPLOAD_DIRS`. HTTP clients need a separate opt-in. For GuildControl, save the diagram alongside the PDF in an approved local folder before planning the send.

## Give a role to a group

For a role grant, GuildControl and Cappyeo 0.32.0 both accept up to 100 exact member IDs in one batch. Cappyeo applies the grants one at a time and reports unknown members individually. With GuildControl, you can inspect the permissions each member would gain before the first grant. A protected account blocks the whole batch at review. If execution pauses safely, GuildControl shows the verified grants and asks you to review the remaining members before continuing. [GuildControl bulk role review](reference.md#reviewed-bulk-member-role-changes) · [Cappyeo bulk role grants](https://github.com/cappyeo/discord-mcp/blob/v0.32.0/packages/mcp-core/src/tools/members/bulk_add_role.ts)

## Open product work

These are specific workflows another release already supports. Where the broader comparison finds shared coverage, the audit records what to improve or measure next. [TODOs for each covered outcome](https://github.com/j-256/guildcontrol/blob/main/maintainers/comparison-audit.md#follow-up-for-outcomes-without-a-demonstrated-lead)

| Operator need | GuildControl TODO | Released example |
| --- | --- | --- |
| Edit an announcement with transported file bytes | Check how to hand off generated files through an owned local root when migrating. [Reviewed attachment edits](reference.md#reviewed-existing-message-attachment-edits) support retention by exact ID, replacement inline uploads, and explicit embed clearing. | [Cappyeo 0.32.0 composer](https://github.com/cappyeo/discord-mcp/blob/v0.32.0/packages/mcp-core/src/tools/messages/_lib/composer.ts) |
| Reply with generated files held in memory | Measure the extra handoff needed to place generated files in an owned local directory. [Reviewed collection replies](reference.md#reviewed-local-file-attachment-messages) accept multiple local uploads and bind the exact reply and notification audience. | [PaSympa 2.8.0 reply handler](https://github.com/PaSympa/discord-mcp/blob/v2.8.0/src/tools/messages.ts#L505-L535) |
| Recover selected edits from a server reorganization | Group edits to existing roles and channels, resume an interrupted group, and review which edits to undo. Cappyeo's released tools support grouped apply and selective restore. | [Cappyeo 0.32.0 apply](https://github.com/cappyeo/discord-mcp/blob/v0.32.0/packages/mcp-core/src/tools/guild/change_apply.ts) · [Restore](https://github.com/cappyeo/discord-mcp/blob/v0.32.0/packages/mcp-core/src/tools/guild/change_restore.ts) |
| Set up DeepSeek Harness without hand-editing its launcher | Generate the Cordis YAML entry during setup. | [Cappyeo 0.32.0 launcher generator](https://github.com/cappyeo/discord-mcp/blob/v0.32.0/packages/mcp-server/src/lib/client-snippets/deepseek-harness.ts) |

## Try it or plan a switch

[Connect your bot and verify a read](getting-started.md) if you're starting fresh. Already using another connector? [Generate a migration plan for your installed version](migration.md) to match the tasks you use to GuildControl workflows.

To browse the tools in your installed version, run `guildctl catalog --html guildcontrol-catalog.html`, then open the generated file in your browser. Plain `guildctl catalog` starts a stdio server and waits for an MCP client.

The GuildControl examples describe the source revision containing this guide. Competitor findings are scoped to the linked releases. [Sources and methodology](https://github.com/j-256/guildcontrol/blob/main/maintainers/comparison-audit.md)
