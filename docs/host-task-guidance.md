# Host task guidance

GuildControl ships optional host-installable task skills for deliberate channel digests and moderation review. The MCP host performs the reasoning. The connector supplies bounded scoped reads and existing reviewed plans; installing a skill neither enables a toolset nor grants read or write authority.

The skill bundle version is recorded in `skills/manifest.json` and each skill's frontmatter. It versions the guidance independently of the package. The manifest records only the canonical routes needed by these tasks, rather than duplicating the server's full tool catalog. Discover actual availability, input schemas, and limits from the connected server.

## Install into a host

1. Obtain the `skills/` directory from the selected GuildControl npm release package or source checkout. Keep the release version and the bundle version together in your host installation record. The bundle contains `guildcontrol-channel-digest/SKILL.md` and `guildcontrol-moderation-review/SKILL.md`; each directory is a self-contained skill.
2. Consult your exact host version's instructions for importing a directory containing `SKILL.md`. Import or copy each complete skill directory into the host's supported skill location. Choose a project or user scope deliberately. Do not copy the enclosing `skills` directory as though it were a single skill. Do not overwrite a local customization without review.
3. Connect the host to the intended GuildControl MCP server using the existing [getting started guide](getting-started.md). Skills contain no credentials, server configuration, or policy. Keep tokens in the protected credential mechanism selected for that connection.
4. Refresh the host's skill catalog, then confirm both skill names and bundle versions appear. Inspect the connected server's advertised tools and prompts. With focused or progressive discovery, select each hidden tool by its exact name and refresh the tool list before calling it. Disabled policy scope remains disabled.
5. Invoke one skill with exact IDs and a bounded read budget. Verify the host stops after the requested evidence or review and does not claim a Discord change occurred.

`SKILL.md` frontmatter is the portable distribution format. Skill import paths, explicit invocation syntax, automatic skill selection, MCP prompt presentation, tool refresh, and approval dialogs differ by host and version. No host/version compatibility matrix or live installation certification is implied. If your host cannot import skills, open the selected file and supply its instructions as task context together with your bounded request; this uses the same canonical MCP tools but does not establish native skill support. A host that cannot provide the required write approval and signed interactive confirmation cannot perform an execution handoff.

Installing these files does not install a listener, scheduler, connector-owned model provider, content archive, or autonomous moderation runtime. Updating GuildControl does not update a manually copied skill: compare the bundle version, review changes, replace the selected directories deliberately, and refresh the host catalog. Remove those imported directories through the host's supported mechanism to uninstall; connector policy and credentials are separate.

## Use a channel digest

Select `guildcontrol-channel-digest` using your host's skill interface. For example: "Summarize channel ID 123456789012345678 in guild ID 234567890123456789 once, reading at most 30 messages. Identify decisions and stated action items with message IDs and timestamps, and report coverage gaps."

The single-channel route reads one page. The catch-up route accepts exact selected channels and caller-retained cursors and makes one bounded call. A full page is not a complete time-range audit, initialization is not unread status, and unavailable or omitted content remains unknown. The host produces the digest and controls any separately requested retention under its own privacy policy. The connector retains no digest or cursor. The task does not publish a digest or start a timer.

## Use moderation review

Select `guildcontrol-moderation-review`. For example: "Review the exact message IDs I provide in channel ID 123456789012345678, using only those messages and one context page of at most 20 messages. Report the evidence and missing context. Stop before any changes."

For a requested intervention, supply the exact target IDs, selected supported action and parameters, audit reason, and unique one-shot operation key. The skill uses the existing member moderation or message deletion planner and stops after presenting evidence, consequences, blockers, and the keyed plan digest. A review does not infer authority or select punishment from an allegation alone.

Execution is a separate explicitly requested task. The exact canonical execution workflow requires MCP host write approval, signed interactive confirmation, a fresh matching review, and every connector-side policy and audit gate. Preserve the complete exact request, one-shot key, and reviewed digest in a caller-owned handoff. Changed intent or stale evidence requires another review. The skill never substitutes an immediate mutation tool, schedules enforcement, or retries an uncertain mutation.

## Validation boundary

The focused source test checks that shipped skill tool and prompt references exist in canonical catalogs, review routes cannot become write routes, and optional destructive handoffs still require the canonical signed approval and fresh-plan contracts. This catches catalog drift; it does not prove a model follows the prose, certify a host version, establish live Discord availability, or prove complete evidence from a bounded read. Validate those separately in the intended host and scope before relying on them.
