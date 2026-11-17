# Migrate from another Discord MCP

[Getting started](getting-started.md) | [Field comparison](comparison.md) | [Complete reference](reference.md) | [Privacy policy](../PRIVACY.md) | [Support](../SUPPORT.md)

GuildControl MCP can produce an inventory-backed, release-scoped switching plan for every competitor in the scored local comparison and retains the audited versions offered by previous published GuildControl releases. The planner maps audited source tools into operator outcomes, then routes each outcome to this connector's least-privilege presets, additive recipes, exact target tools, and reviewed lifecycles. Complete source-name accounting does not certify argument, field, default, return-shape, or execution equivalence; reconstruct each intended operation and retain the documented qualifications.

`migrate plan` reads only bundled public migration evidence. It does not scan another checkout, read an existing policy or MCP host file, resolve a credential, contact a network or Discord endpoint, rewrite prompts or arguments, or change anything. Source environment variables never become an alternate policy interface. The only environment value shown in staged commands is a non-secret reference to the bot-token variable selected by a new schema-v2 configuration file.

Before choosing target workflows, use [selected source reference inspection](source-usage-migration.md) to map exact audited tool names found in explicitly selected credential-free text/code files. The bounded local command reports references and existing migration outcomes; it does not execute source or certify runtime use, field equivalence, or migration completion.

Audit-history outcomes can use bounded descending or ascending pages and exact actor, action, and target selectors through `list_guild_audit_entries`. A page and its lookahead cursor establish only that observation, not a complete history or target absence. Target filtering is documented in Discord's OpenAPI schema; live honoring remains unverified and mismatched rows fail without a scan or target lookup. See [privacy-safe guild audit logs](reference.md#privacy-safe-guild-audit-logs).

For authored command metadata, audit the pinned application's inventory to select exact IDs, then call `get_application_command_definition` for each selected global or guild command under the configured guild read anchor. This transient read preserves omitted, null, and reported fields and needs no write capability. It does not automatically export a rich inventory or certify editable payloads, invocation permissions, complete localizations, or runtime equivalence. See [exact command definition reads](reference.md#exact-transient-application-command-definition-reads).

## Supported source releases

Run `migrate list` instead of guessing an alias:

```bash
guildctl migrate list
guildctl migrate list --json
```

The catalog contains these immutable source IDs:

| Source ID | Audit basis | Baseline |
| --- | --- | --- |
| `cappyeo@0.25.0` | Public version tag resolved to a commit-pinned source snapshot | `channel-reader` |
| `cappyeo@0.26.0` | Public version tag resolved to a commit-pinned source snapshot | `channel-reader` |
| `cappyeo@0.27.1` | Public version tag resolved to a commit-pinned source snapshot | `channel-reader` |
| `cappyeo@0.31.1` | Public version tag resolved to a commit-pinned source snapshot | `channel-reader` |
| `cappyeo@0.32.0` | Public version tag resolved to a commit-pinned source snapshot | `channel-reader` |
| `cappyeo@0.32.1` | Public version tag resolved to a commit-pinned source snapshot | `channel-reader` |
| `cappyeo@0.34.1` | Exact tagged source, including conditional discovery, architecture alias, and optional Event tools | `channel-reader` |
| `hypark@0.1.1` | Public version tag resolved to a commit-pinned source snapshot | `channel-reader` |
| `jaimen-bell@0.1.1` | Exact PyPI release and matching commit-pinned public source without a source tag | `server-observer` |
| `oratorian@1.1.4` | Public version tag resolved to a commit-pinned source snapshot | `channel-reader` |
| `oratorian@1.2.0` | Exact tagged source and byte-matched npm build, including the expanded forum, poll, permission, and bot-profile tool surface | `channel-reader` |
| `orygn@2.0.0` | Exact tagged source with complete selected-toolset registration accounting | `channel-reader` |
| `orygn@2.2.2` | Exact tagged source with the full and selected-toolset union, including changes to existing tool contracts | `channel-reader` |
| `pasympa@2.1.1` | Public version tag resolved to a commit-pinned source snapshot | `channel-reader` |
| `pasympa@2.2.0` | Public version tag resolved to a commit-pinned source snapshot | `channel-reader` |
| `pasympa@2.4.0` | Exact tagged source covering full, selected-toolset, and read-only registration | `channel-reader` |
| `pasympa@2.6.2` | Exact tagged source and byte-matched npm build, including full, selected-toolset, and read-only registration | `channel-reader` |
| `pasympa@2.7.0` | Exact tagged source and byte-matched npm build, including the expanded file delivery contracts and CLI selection | `channel-reader` |
| `pr5ias@1.1.1` | Exact `1.1.1` tag matches npm source and published files; includes dynamic-pack and raw dispatch tools | `channel-reader` |
| `qungtai@0.2.0` | Exact tagged source with complete recursively loaded operation descriptors | `channel-reader` |
| `targeted-reader@1.0.0` | Version-matching commit-pinned public source without a source tag or installable Registry package | `channel-reader` |
| `thestreamcode@0.2.0` | Exact tagged runtime source; runtime equivalence to the distinct npm publishing source was checked | `channel-reader` |
| `willuhm@1.1.1` | Public version tag resolved to a commit-pinned source snapshot | `channel-reader` |

This table describes the catalog built from this source revision. The [field comparison](comparison.md) scores the latest audited release of each competitor, while older rows here preserve release-exact planning for source versions offered by published GuildControl releases. An installed package may have a different catalog; use its `migrate list` output to select a supported ID.

Each entry includes its Registry identity, commit-pinned evidence URL, audit fidelity, complete source-tool inventory digest, mapping summary, limitations, and manifest digest. Untagged evidence stays visibly weaker; the planner does not turn a version-matching public source snapshot into a tagged-source claim.

## Generate the exact plan

Choose the source ID shown by `migrate list`:

```bash
guildctl migrate plan cappyeo@0.34.1
```

The terminal report accounts for every audited source tool exactly once. Each outcome group includes:

- The source tool names covered by that group
- A `supported`, `review-required`, or `intentionally-excluded` disposition
- Canonical target tools when an outcome exists
- A named additive recipe when one safely represents the policy change
- The operator action required when exact configuration needs the offline workbench
- The trust-model change between the source operation and the target lifecycle

The report also binds the source manifest and complete inventory to the negotiated production catalog. A target tool missing from that catalog stops planning instead of producing stale guidance. The final plan digest covers the normalized source, target, mappings, staged commands, limits, and non-execution disclosures.

Add `--json` for deterministic machine-readable evidence:

```bash
guildctl migrate plan cappyeo@0.34.1 --json
```

JSON is suitable for review automation, but it is not a generated policy. `configurationImported`, `argumentsTranslated`, and `hostSettingsChanged` remain `false`.

## Open the private interactive guide

Add `--html FILE` to create a standalone guide without replacing an existing file:

```bash
guildctl migrate plan cappyeo@0.34.1 --html ./cappyeo-migration.html
```

The file is created exclusively with mode `0600`. It contains the exact plan, source and target evidence, searchable outcome cards, disposition filters, tool-level accounting, copyable commands, visible limitations, and an in-memory checklist. It loads no external asset, makes no automatic request, persists no browser state, and embeds neither the output path nor a credential value. Activating a source or Registry evidence link is an explicit browser navigation.

`--html` can accompany `--json`. The JSON output then includes the HTML export receipt with its path, byte size, plan digest, and HTML digest.

## Read the dispositions correctly

`supported` means the target has the complete operator outcome and the planner names its canonical route. It does not mean source arguments can be copied unchanged or that Discord permissions are ready.

`review-required` means the outcome exists but its authority, input, result, or failure model materially changes. Immediate source writes commonly become a plan and execute pair with exact local scope, permission and hierarchy proof, signed approval, durable coordination, non-retry behavior, exact readback, and ambiguity quarantine. Review the named target tools and enable only the required recipe or workbench fields.

Cappyeo's bundled component-template send maps to `compile_component_template` before the ordinary component-message lifecycle. Select one typed local template and supply its named fields, or rebuild a custom layout with `preview_component_layout`; never copy a source `vars` map, custom ID, remote-media URL, or raw component tree into the target request. A source link button may become only an explicit strict `cta` or callback-free `link-row`: inspect the complete normalized destination, add its exact canonical HTTPS origin to `scopes.componentLinkOrigins`, and retain the destination through review. A source custom-ID button has no mechanical mapping. Only when its intended outcome is one private bounded request may you replace it with a `request-row` label and optional style after separately configuring exact native Interaction guild, channel, and user scope and installing the managed command; the connector generates a new authenticated ID and never preserves the source callback route. Selects, modals, generic callbacks, and automatic actions remain intentionally excluded. Compilation sends nothing, inspects no policy, and grants no authority. Copy its exact returned `components` and reviewed notification IDs into `plan_component_message`, then retain the exact request through execution and verification.

Cappyeo 0.32.0's `members_bulk_add_role` maps to the separately scoped `plan_bulk_member_role_change` and `execute_bulk_member_role_change` lifecycle. Select one exact role and 2-25 exact members per reviewed batch; use the single-member role workflow for one target, and split larger source batches only after reviewing each target set and the previous batch's terminal evidence. Source success counts and member IDs do not substitute for GuildControl's durable child checkpoints or fresh continuation plan.

Cappyeo's `channels_modify` with `lock_permissions: true` has a bounded combined route through `plan_channel_move_sync` and `execute_channel_move_sync`: one exact child, separately allowed destination category and complete reviewed policy snapshot in one channel PATCH. Reauthor four explicit acknowledgements under intersected ordering/sync authority and the new destination scope. Empty destination policy removes all child-specific overwrites. Strict matching200 precedes independent child/category, policy, management and topology readback; raw positions must remain unchanged under a conservative local rule, and unexpected normalization is uncertain. Existing same-parent sync and anchor-relative placement retain their separate contracts. Qungtai's native bulk lock flag is not the same outgoing operation: bulk, numeric/relative placement, other metadata combinations and source always-PATCH side effects remain unclaimed.

Cappyeo and Qungtai's explicit existing-channel text/announcement selector maps to `plan_channel_type_conversion` and `execute_channel_type_conversion`, with separate exact guild/channel authority and three publication/follower/history acknowledgements. The target sends type only in an observed `NEWS` guild, preserves observed thread metadata and minimized webhook identities, and exposes archive bounds, unobserved remote followers and unverified history/copy effects. Incoming follower conflicts are directional. Other type enum values, mixed metadata/parent/policy requests and always-PATCH side effects remain unclaimed; reverse conversion is not rollback.

Orygn and Pasympa's combined thread listings have a bounded `list_threads` route under separate exact discovery scope. Initial pages retain separate active/archive provenance; later pages use one archive family and its lossless typed cursor. Message Content is unnecessary for metadata listing, and raw incidental starter/member expansions are discarded. Inspect private membership, timestamp ties and continuation limits rather than treating the result as a complete atomic history.

Qungtai's `discord_search_threads` has a separate `search_threads` mapping with `threadIndexedSearch` and literal incidental-content acknowledgement. Metadata-only output remains usable without enabled Message Content; deliberate starter output needs fresh authoritative enabled evidence and strict identity binding. Actual 202 readiness is distinct from an empty 200 result, retry-hint units remain unknown, and continuation uses raw row counts. Runtime filter/type/private/index semantics and full raw source projection remain qualified.

`intentionally-excluded` means no complete connector equivalent is offered. Connector-owned AI calls, arbitrary API dispatch, background automations, content archives, generic workflow execution, and automatic restore stay outside this boundary. A nearby manual route is not an equivalent executor. Keep a separately chosen source service if an excluded outcome is required; do not silently drop it when switching.

## Release-specific differences

The [completed comparable-release audits](comparison.md#current-comparable-release-audits) record both useful source capabilities and the limits of replacement. Exact source names, supported target routes, unsupported fields, and trust changes appear in each generated plan. `review-required` may cover a deliberately narrower reauthored payload; inspect its instructions before treating a grouped source tool as fully replaceable.

For Cappyeo 0.34.1, the inventory includes progressive wrappers, the architecture alias, and optional Event tools, not only the canonical catalog. Older published source IDs remain available with their earlier inventory scope; use the new audited ID for the complete conditional union. Progressive wrappers become outcome discovery followed by canonical typed calls. The architecture entry point requires a newly authored supported blueprint and grants no model generation or execution authority. Generic workflows, existing-guild convergence and selective restore, durable Event delivery and accepted-event-bound replies have no complete target equivalent. Host-side tool sequences and separately reviewed message or DM workflows do not port their durable execution state or delivery guarantees.

Cappyeo's exact subscription lookup becomes `get_application_subscription` with the exact separately configured user and configured current-application subscription SKU. GuildControl sends Discord's required user filter and checks subscription identity and all SKU ownership before projection. Entitlement-list history uses explicit `includeEnded` and `includeDeleted` selectors within the same exact beneficiary and SKU scope. Historical rows and subscription status do not establish access. Entitlement links, unconfigured related SKU IDs, and payment geography remain omitted; fulfillment, gifting, parent linkage, and unknown types remain qualified as count-only unknown evidence rather than complete source-output equivalence.

Cappyeo's application-object settings are distinct from global bot-user profile changes. Whole-registry command overwrite and caller-OAuth command-permission writes remain excluded. Native response/follow-up creation has a private bounded target route; source reusable-token response-message reads, edits, and deletes do not. Public widget JSON, standalone DM channel opening, arbitrary user lookup, and arbitrary typing signals have no matching target lifecycle. Installed-guild previews, the standard sticker-pack catalog and pure widget image URL synthesis have bounded separately scoped read routes. Other-member and pinned-bot self Stage controls have distinct reviewed mappings described below. Supported entitlement consumption and test-entitlement changes use their own reviewed application-bound routes.

Qungtai 0.2.0 and Pr5ias 1.1.1 local-file send variants can use the strict `files` branch of `plan_attachment_message` and `execute_attachment_message`. Reconstruct only exact channel, owned local paths, upload names, selected descriptions and optional plaintext; the collection shares one configured byte allowance. Review the complete manifest, permissions, post-pending fresh byte proof and independent attachment metadata readback. This branch suppresses notifications and creates no reply. It does not preserve remote sources, rich composition, editing or retention, explicit spoiler/title/MIME selectors, compound actions, larger uploads, CDN-byte integrity or rendered order. Existing single-file replies and selected user notifications remain a separate legacy shape.

Forum and media starters with text or bounded owned local files use `plan_forum_post` and `execute_forum_post` with the exact independently allowlisted parent. Review its observed type, application and bot identities, complete permissions, selected tags, settings, notifications, and final freshness evidence. Completion requires matching response and independent thread/starter reads. File starters require independent exact attachment scope, owned roots, byte limits, and `Attach Files`, and use one atomic multipart request. Review local disclosure and metadata-only verification; no remote byte hash is established. Authored embeds, components, stickers, remote media, transported file data, and compound tag replacement remain unfinished variants; an upload after creating a text post is not an atomic rich starter. Media eligibility and live server acceptance remain qualified.

For PaSympa 2.4.0, combined active/archive thread discovery uses the separately scoped `list_threads` route with separate sampled arrays, explicit coverage and caller-held continuation. Membership-screening form terms and descriptions are a different Discord resource from Community onboarding and an individual member's verification bypass. The screening tools remain excluded, including in the corrected historical mappings. Static DM embed text fields use the reviewed direct-message send/edit lifecycle; omitted or empty edit content preserves observed plaintext. Media, embed URL fields, new embed replies, and rich combinations remain unsupported; text, Components V2, and private-file DMs retain their distinct contracts. Exact active forum-post retirement has a separately scoped reviewed route; archived deletion remains unsupported. An event-associated invite uses the same reviewed finite private-file lifecycle with explicit `eventAssociation`, separate exact event scope, and independent event-query plus native-event proof. Reauthor unlimited source uses and returned bearer URLs into finite limits and private custody; this shares the parent event without choosing an occurrence or certifying recipient eligibility.

PaSympa 2.6.2 adds batch role updates, thread membership changes, and native polls. Rebuild bulk role and deletion selections from exact IDs and use independent target plans. GuildControl supports message-anchored and standalone public threads in text and announcement channels, and standalone private threads in text channels. Review thread creation, any unarchive, and membership changes separately. Poll creation and early ending also have separate reviewed routes. A source dry run, elicitation response, progress event, or unfinished batch is evidence about the source operation only.

Oratorian 1.2.0 adds scoped alternatives for Discord-indexed search, permission views, role holder counts, forum reads and supported writes, native polls, and selected bot presentation changes. Review the target's narrower input and output contracts. Forum-post deletion and management of an existing invite's acceptance list are excluded. An eligible replacement uses a new finite invite with private-file delivery and independent review of any exact user restriction or persistent role grant.

PaSympa 2.7.0 keeps the same tool names and adds optional files to seven send, reply, forum, embed, and webhook contracts. Reauthor an eligible send or reply using one reviewed local file and optional plain text. Keep multi-file sends, combined file and embed bodies, file-bearing forum openers, and webhook uploads in a separately authorized source workflow when needed. The source's command-line toolset and read-only flags select callable tools and grant no target scope.

For OrygnsCode 2.0.0, mixed build execution, structural undo, scheduling, stored blueprint management, runtime subscription changes, and fuzzy cross-resource name resolution are not imported. A caller-retained structural capture is only the supported subset of source blueprint export. Source default per-server bot-profile edits must not become global profile changes: the self nickname has an exact member route, and per-guild avatar/banner overrides use the independent `guild-bot-profile` tools with exact guild scope, local owned images, signed review, and metadata-only independent readback. Bio and image restoration remain unsupported; raw source URLs or image data must not enter the local-file contract. Source global username/avatar/banner edits require the separate global acknowledgement. Member-role filters must be replaced with an independently enumerated finite exact-ID set and reviewed batches; their automatic filtered executor is not preserved. Archived thread/post retirement remains unsupported. Voice occupant IDs and observed flags have a separately scoped finite Gateway baseline route; ongoing rosters, source display labels, and fuzzy channel selection are not imported. Bounded exact thread-member pages and active thread/post retirement use independent scopes and the documented read or review lifecycle.

OrygnsCode 2.2.2 retains the registered names and changes some operations under those names. Review the independently selected exact message IDs in GuildControl before any deletion. Use separate reviewed asset operations for supported portions of source batches. Source asset backups, selective undo, usage records, guild allowlists, and saved bot settings do not carry over. GuildControl role configuration is limited to standard roles and excludes source `@everyone` edits.

For qungtai 0.2.0, existing-invite target-user administration and processing jobs, recurring-event occurrence exceptions, join-request review, account connections, arbitrary public-only resources, standalone DM creation, and persisted attachment downloads are excluded. GuildControl separately supports a new finite private-file invite with exact-user acceptance and verified target-user processing, plus recurring scheduled-event series changes. Transient native attachment inspection returns no saved-file path. Source bulk guild-role updates mean role positioning, not member-role grants. Verification-bypass changes use their own reviewed lifecycle; whole-role-set replacement and unsupported member flags are not copied.

For TheStreamCode 0.2.0, ordinary structural and administration operations have reviewed routes, but persistent snapshots, stored diffs, automatic pre-restore backups, cross-guild restore, and optional restore deletion are not imported. Caller-retained capture and additive reconstruction do not preserve that recovery system or its data. The tagged runtime matches the npm publication source, while publishing metadata and workflow differ; the audit does not attribute the tag's workflow to the published package.

For pr5ias 1.1.1, source packs and nested discovery become canonical target discovery and explicit calls. The raw API dispatcher, automatic template importer/builder, persistent role-menu/ticket/welcome/rule/staff-command runtime, generic jobs, filtered background role jobs, content backups and replay, feedback reports, multi-bot credential routing, in-band authority changes, and guild creation are excluded. A manually authored blueprint or smaller reviewed role batch is an adjacent alternative. Source rich compound send/pin/crosspost/repost is not reproduced atomically by separate target operations. Remote embed media and identity overrides must not enter the target's plain or static message contracts.

Default webhook avatar creation and modification use explicit local owned static-image set or clear within the existing reviewed webhook tools, with independent `webhookAvatars` policy and `webhookAvatarRoots`. Preserve exact action/channel authority, nullable ownership evidence, private creation custody, full post-pending review and metadata-only readback. Reconstruct source remote images locally; per-message presentation, rich publication, animation and CDN byte/render/erasure guarantees remain unclaimed. Clearing an existing avatar needs no image roots or credential store, and the standard completion-record boundary remains qualified.

Scoped preview migration uses `get_guild_preview` for Orygn 2.0.0 and Qungtai 0.2.0 under exact installed-guild profile-audit scope, fresh pinned identity and independent membership evidence. Arbitrary discoverable outsider lookup and richer raw assets remain unclaimed. Cappyeo 0.34.1 `stickers_list_packs` uses the separately enabled `list_sticker_packs` catalog read, retaining every accepted response row with separate projection coverage. Optional/null observations and prose/schema differences remain explicit; downloads, purchase, entitlement, sendability, worldwide availability and public widget payloads are not inferred.

Cappyeo's `guild_get_widget_image_url` is pure URL synthesis, mapped to `get_guild_widget_image_url` with separate exact installed-guild read policy and fresh bot anchor checks. It preserves the five-style selection and `shield` default without requesting or rendering the image; availability and later external fetch effects remain unverified. Orygn's `get_server_widget` reads authenticated settings and maps to `get_guild_widget_settings`, with full field equivalence separately uncertified. Cappyeo and Qungtai public widget JSON variants remain unfinished: Discord documents possible invite generation during GET, so their read-only source labels do not establish a passive target contract. Neither settings inspection nor URL generation closes JSON/member/invite projection coverage.

Across these releases, standalone target creation supports category, text, forum, voice, Stage, announcement, and media channels through the reviewed channel-creation lifecycle. Preserve its type-specific field limits and feature checks. Supported initial permissions have a bounded standalone `initialOverwrites` route with independently enabled capability and exact ordinary role/user scopes. Reauthor named explicit changes or restricted VIEW on an empty or reviewed parent base; deliberate replacement requires additional acknowledgement and scope for discarded restrictions. One create request carries the full policy, with complete Gateway topology, post-pending freshness, exact response/GET and unchanged modeled visible survivor evidence. Owner/admin bypass, member denies, connected voice/category-child visibility and membership changes limit audience claims; offline verification does not prove provider atomic visibility or live empty/category normalization. Source private/read-only sugars and raw masks are not copied blindly, and scaffolds, blueprints and clones retain their own contracts. Explicit initial raw `position` has a bounded standalone route requiring complete Gateway topology, exact response/GET agreement and unchanged survivor positions. It does not promise visual rank or accept provider renumbering, issue a repair reorder, or extend scaffolds, blueprints or clones. Standalone forum/media creation can include reviewed initial ordered tags, default reaction, sorting, thread slowmode, tag filtering, and required-tag policy through `forumSettings`; layout is forum-only. Preserve explicit field presence and nulls, server-assigned tag IDs, final emoji eligibility, and exact POST/readback agreement. Media entitlement and the prose/OpenAPI creation differences remain qualified; scaffolds and blueprints do not accept this object. Explicit voice/Stage settings use a reviewed voiceSettings object with fresh guild and region eligibility; cloning remains a separate operation. Do not substitute a create-then-permission-edit sequence for inline initial policy. Separate guild profile, settings, Community, onboarding, voice, forum, and template resources retain their own lifecycles. Exact active forum/media post tag replacement and pin/unpin use the reviewed thread-governance lifecycle with complete parent tag and current flag evidence. Forum/media default reactions and sort order, plus forum-only layout, use reviewed channel metadata with complete known-role emoji eligibility. Explicit default and posting-policy settings repeat full keyed review after pending audit and require exact response/readback agreement; a mismatch is uncertain. Stable forum-tag creation and metadata updates also accept an exact available role-eligible guild emoji, including managed assets, through customEmojiId, with complete inventory and bot role eligibility bound into review; Unicode clearing remains explicit and mutually exclusive. Forum/media tag ordering uses an exact complete orderedTagIds permutation through the same reviewed lifecycle, preserving every observed tag field. Media tag definitions use the same exact scope and original-type verification. Named requireTag metadata preserves unrelated flags with a conservative unmoderated-tag policy; defaultTagFilter selects search matching, not posting requirements. Exact documented preferred-locale strings use the separately reviewed guild-settings lifecycle on an observed Community guild under conservative local policy. Preserve missing locale evidence as unknown; null/reset behavior, non-Community variants, preview-only ar/he, and blueprint locale remain unclaimed. Server icon, banner, invite splash, and discovery splash use the separate exact-guild media lifecycle with independent write scope, owned local files, feature eligibility, explicit observation, and strict metadata readback. Remote image inputs require caller-side reconstruction; remote byte equality, prior-image restoration, feature-loss clears, and unsupported formats remain unclaimed. Arbitrary feature toggles, Community disablement, raw webhook payloads, and compound multi-field writes are not silently imported.

Absolute member timeout intent uses `timeoutUntil`, separately from dispatch-relative minutes or seconds. Reauthor exact explicit-offset source deadlines and review their lossless UTC normalization; null removal stays `remove-timeout`. The fixed instant is not extended after approval. Local expiry/horizon checks, independent fresh identity and administration authority, one-shot ownership, strict mutation response and exact member readback apply. Provider precision acceptance, transit expiry, fractional dispatch-relative durations and compound atomic member updates remain qualified.

Cappyeo's `guild_modify_user_voice_state` has a reviewed other-member Stage route through `get_stage_participant`, `plan_stage_participant_change` and `execute_stage_participant_change`. Preserve exact already-connected guild/channel/member targeting, separate Stage and member-voice policy, local hierarchy restrictions, private session evidence and explicit unknown bot-kind timestamp rules. The reason remains local, exact empty 204 acknowledgement precedes independent state readback, and uncertainty retains all intersecting claims. Pinned-bot self controls use their independent desired-state workflow. Automatic joining, raw session disclosure, other-member arbitrary compound payloads and provider server-time/audio guarantees remain unclaimed.

Cappyeo's `guild_modify_current_voice_state` uses `get_current_stage_state`, `plan_current_stage_state_change` and `execute_current_stage_state_change` for the exact already-joined pinned bot. Reauthor at least one explicit suppression or nullable fixed request-time selector, or both, under separate self authority without enabling other-member changes. MUTE_MEMBERS applies only to selected unsuppression; REQUEST_TO_SPEAK applies only to a selected nonnull request time. Exact selected state and local preservation of omitted fields must match independent readback. Fixed times are never rebased or given moderation's horizon, and readback can observe the exact time after it becomes past. Source always-PATCH collateral, omission-only requests, joining, external runtime ownership, compound precedence and provider precision remain unclaimed.

Linked Stage migration uses explicit `scheduledEventId` plus `acknowledgeScheduledEventEffects` within the reviewed Stage lifecycle, independently scoped to the event ID, Stage channel and event-audit guild. Preserve the non-recurring subset, creator-sensitive local event authority, exact private metadata and fixed permitted observed-effect matrix. One Stage mutation is followed by exact Stage/event/final Stage observations, without an event PATCH, polling, retry or rollback. Event activation, completion, causation, subscriber delivery and atomic cross-resource state are not guaranteed. Start/update no-op sends no notification; selected absent end refuses. Raw metadata, profiles and image hashes remain private, optional-field schema/prose differences stay qualified, and standard completion-record limits remain.

Deliberate role and everyone/here notifications use the separate reviewed `plan_broadcast_message` and `execute_broadcast_message` route with independent local capability and exact audience scopes. Reauthor a mention-free plain body and review the generated prefix, fresh Discord permissions, and dynamic audience selector. A source's immediate, mixed, rich, or thread notification payload is not automatically equivalent. Recipient enumeration, client preferences, and push delivery remain unverified; ordinary user-only message routes keep their existing limits.

Native poll answers accept mutually exclusive Unicode or exact same-guild custom emoji selectors through reviewed creation. Custom IDs require complete available and bot-role-eligible evidence, including managed state in freshness, signed review, one-shot dispatch, and independent response/readback matching. Raw emoji objects, external/application-owned asset variants, question emoji, and rich compound source messages are not imported.

Exact thread-member discovery uses `list_thread_members` with a separate opt-in capability and exact audited thread scopes, affirmative application `GUILD_MEMBERS` capability, current private/public access proof, and caller-held bounded pagination. Discord v10's fixed paginated member expansion is received and immediately discarded. Returned membership IDs, timestamps, flags, and page coverage do not import raw profiles, fuzzy names, source display labels, complete snapshot semantics, or write authority. Ordinary exact selected-user membership tools keep their narrower privacy behavior.

Exact voice-member discovery uses `list_voice_members` with independent exact guild/channel scopes, complete `VIEW_CHANNEL` plus `CONNECT` proof before and after a short-lived fixed-intent Gateway connection, and bounded baseline output. It closes after the target baseline and stores no roster. Missing flags remain unknown; `currentOccupancyVerified` stays false. Repeated reads consume the shared process Identify budget, and other processes can still consume the application allowance.

Target direct-channel retirement covers exact guild categories, forums, media, Stage, text, voice, and announcement channels. Announcements require follower-impact review and explicit no-recovery-artifact acknowledgement. Active exact-thread and forum/media post retirement uses the separate thread retirement capability and allowlist, both irreversible-loss acknowledgements, signed review, and exact response plus independent Unknown Channel evidence. Archived thread deletion and DM channel deletion remain unsupported; no unarchive or broader authority is imported automatically.

## Follow the staged path

First generate `guildctl migrate plan SOURCE` as shown above. That report emits the source-specific commands in this sequence; `catalog --check` only verifies the installed target contract.

1. Run the report's emitted `guildctl catalog --check` command to fingerprint the installed target contract without credentials or execution.
2. Run the same report's emitted `guildctl setup --preset ...` command from a canonical private directory after replacing placeholder Discord IDs. This creates a new strict schema-v2 policy and references the token without embedding its value.
3. For each needed recipe, run the emitted `recipe plan`, review the complete proposed configuration and risks, then use its fresh digest in the emitted `recipe apply` command. Skip recipes for outcomes you do not need.
4. Use `config workbench` for an exact capability not represented by a named recipe. Download and validate a candidate, then use the separate config plan and confirmed apply workflow. Do not edit broad authority into the source plan.
5. Run `host --config ... --html ...` to generate the selected MCP host projection without changing the host. For a supported static JSON destination, use `host plan` and its exact confirmed `host apply` to preserve unrelated state with a recoverable backup, then run read-only host inspection. Otherwise merge only the owned projection manually.
6. Run offline doctor, online doctor, and smoke in that order, then reload the host and complete one read-only request. A clean smoke result proves a real stdio negotiation and read-only connector path, not correct third-party host translation or every future Discord operation.
7. Check each required source outcome against the complete mapping before disabling the old server. Revoke any obsolete source credential separately; this planner never changes Discord Developer Portal state.

Placeholder values such as `GUILD_ID`, `CHANNEL_ID`, `USER_ID`, and `PLAN_DIGEST` are intentionally invalid until replaced with reviewed operator input. Commands never contain inferred IDs or a token value.

## Configuration remains a clean break

Migration guidance does not restore legacy environment-policy compatibility. Normal operation still accepts one strict non-secret configuration file or one non-secret managed profile, plus only the exact secret sources referenced by it. A source project's broad write toggle, allowlist variables, transport mode, or provider settings are evidence to review, not policy to import.

The planner recommends the narrowest read-only preset that can represent the source's normal read outcome. Write authority is separate. A named recipe is additive and cannot remove or silently redistribute existing policy. Other features require explicit workbench review because a generic recipe would overstate equivalence.

## Privacy and custody

Planning is fully offline. It reads the compiled target catalog in memory, but it does not execute a target tool. It reads no source file, local policy, host setting, environment value, secret file, token, Discord content, activity journal, or coordination record. It starts no child process, opens no Gateway, exports no telemetry, and creates no activity record.

The source manifests contain public release identities, public evidence URLs, public tool names, target route names, and durable explanatory text. They contain no local path, Discord identifier, username, role name, channel name, message content, credential, or host-specific state.

## What the plan cannot prove

The plan cannot prove that the source deployment used every released tool, that private patches match public source, that prompts use compatible arguments, that a target bot has Discord permission, that an MCP host honors approval and elicitation, or that the old credential was revoked. Run the emitted checks and inspect the live host configuration.

Hosted or non-auditable Registry entries are not offered as source IDs because their exact released implementation cannot be mapped honestly. A different source version also requires a new audited manifest. Do not use the nearest version as a substitute.

## Troubleshooting

If the source ID is rejected, run `guildctl migrate list` and copy the complete `product@version` value. Unversioned names and source paths are intentionally invalid.

If HTML creation reports that the target exists, move the existing file or choose a new path. The exporter never overwrites operator-owned content. A failed partial write is removed before the command reports failure.

If planning reports a missing target tool, stop and run `guildctl catalog --check --json`. The installed package and migration manifest do not describe the same production contract. Reinstall one exact package release rather than editing the plan.

If setup or live verification fails, use the [recovery ladder](getting-started.md#recovery-ladder). Do not broaden Discord permissions, add policy environment variables, paste a token into static host configuration, or skip the exact failing layer.

## Evidence maintenance

The [field comparison](comparison.md#migration-planning-head-to-head) scores the latest audited source releases and records the remaining differences. Tests require the migration catalog to cover every Registry link in the scored local release table, retain the source IDs offered by published GuildControl releases, match every source inventory to its audited digest, and assign every source tool to one outcome group. A newly audited source release needs a source audit, manifest, and documentation update. Update the scored comparison when that release becomes the latest audited version; keep older supported manifests available.
