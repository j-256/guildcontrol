# Inspect selected source references before migration

`guildctl migrate usage` inspects explicit, credential-free local text/code files for exact tool names from one audited competitor release. It maps observed names to the existing release-exact migration outcomes, including review requirements and intentional exclusions. This is finite lexical evidence: a name in a comment, example, string, or inactive branch is a reference, and does not establish runtime use.

```sh
guildctl migrate list
guildctl migrate usage thestreamcode@0.2.0 --file ./automation.ts --file ./operator-notes.md
guildctl migrate usage thestreamcode@0.2.0 --file=./automation.ts --json
guildctl migrate usage thestreamcode@0.2.0 -- ./automation.ts ./operator-notes.md
guildctl migrate plan thestreamcode@0.2.0 --json
```

Use an exact versioned source ID shown by `migrate list`. Repeat `--file FILE` or `-f FILE` for each selected file. `--file=FILE`, attached short values such as `-f./automation.ts`, and bundled short options such as `-jf./automation.ts` are accepted. `-j` is the short form of `--json`. Source selection and options can be interleaved; all paths after `--` are selected files, including names beginning with a dash. Select the source before `--`. Both `migrate usage -h` and `migrate usage --help` print help to stdout.

No bot token, connector configuration, profile, host configuration, or additional dependency is required beyond GuildControl's supported Node.js runtime. The command does not load source modules, run scripts, follow imports, invoke a shell, expand globs, traverse directories, contact Discord or another network endpoint, or discover files in the home directory. Shell glob expansion happens before GuildControl receives arguments; avoid globbing when you need a deliberately reviewed selection.

## Safe file selection and bounds

Select only files you know contain no credentials. Credential paths and credential-like assignments are rejected conservatively, but these checks cannot detect every secret format or distinguish every harmless example. Do not select credential stores, environment files, private keys, host settings, message exports, or other private content stores. In particular, use source and documentation that refer to tool names rather than operational configuration holding secrets.

Files must be process-owned regular files without hardlinks or group/world write permissions. The selected path and every ancestor must be free of symbolic links. Files that change during inspection fail closed. Relative paths resolve from the invocation's working directory. A path reached through an operating-system symlink must be supplied using its actual directory path. Missing files, directories, unsupported extensions, binary control bytes, malformed UTF-8, unsafe permissions, duplicate file selections, credential-like material, and limit violations stop the command without returning partial findings. Errors omit selected paths and source content.

Allowed extensions are `.c`, `.cc`, `.cpp`, `.cs`, `.go`, `.h`, `.html`, `.java`, `.js`, `.json`, `.jsx`, `.md`, `.mjs`, `.cjs`, `.py`, `.rb`, `.rs`, `.sh`, `.toml`, `.ts`, `.tsx`, `.txt`, `.yaml`, and `.yml`. Environment files and paths identifying credentials, secrets, private keys, and private credential directories remain prohibited even when they have an otherwise allowed extension.

Inspection accepts at most 32 files, 256 KiB per file, 2 MiB in aggregate, and 4,096 matching references. A completed human or JSON report must fit within 512 KiB. Exceeding a bound fails without silently truncating evidence. Split a large, deliberately selected input into smaller independent inspections. Separate reports do not constitute a complete project inventory.

## Read the evidence

Human output and `--json` report exact source-tool names, occurrence counts, ordinal file evidence, and the matching release-level outcome mapping. File ordinal 1 is the first selected file, ordinal 2 the second, and so on. Preserve your input selection separately if you need to interpret those ordinals later. JSON includes the audited source evidence, target catalog contract, and migration-plan digest; that digest describes the public migration contract and is not a hash of your source files.

Exact matching is case-sensitive and rejects names embedded within longer Unicode identifiers. Unknown names, namespaced wrappers, escaped strings, aliases, dynamically assembled names, generated references, imported files, and unselected files are outside coverage. The command does not parse language syntax or infer calls and arguments. A no-match result means only that no exact audited name appeared in the inspected text.

The report explicitly sets `runtimeUsageVerified` and `completeMigrationCoverage` to `false`. A supported mapping describes the audited outcome at release level; it does not prove that your arguments, authority, data handling, or workflow migrate unchanged. A mapping may list other source tools in the same outcome group; only entries in the report's `references` array have observed reference evidence. Review the mapping's instructions, target tools, recipes, trust changes, and limitations, and use `migrate plan SOURCE` to review the complete release-level migration plan. Rewrite prompts, application calls, configuration, and policy manually under the corresponding scope and review requirements.

## Privacy and exit status

Source bytes are read into memory for inspection and are not retained by GuildControl. Reports contain no selected paths, filenames, source snippets, line contents, credential values, or hashes of source bytes. The command creates no report file, activity record, receipt, cache, or source archive. If you redirect stdout, you own that resulting report. It contains public tool and migration metadata plus counts and ordinal evidence, so consider whether that reveals workflow information before sharing it.

Exit status is `0` after successful inspection, including no matches. Exit status is `2` for invalid arguments, unsafe or inaccessible inputs, changed files, limits, or other command failure. Program results and help go to stdout; human diagnostics go to stderr. With `--json`, the CLI follows its normal structured error-report convention. No result proves runtime execution, complete source coverage, migration completion, or permission to perform a Discord write.
