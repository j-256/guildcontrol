import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

import {
  assertComparisonMatrix,
  assertComparisonRegistryCoverage,
  collectRegistryMatches,
  comparisonExternalLinks,
  comparisonRegistryRecords,
  loadCurrentRegistryPages,
  projectRegistryPage,
  registrySearchUrl,
  registryVersionUrl,
  SELF_REGISTRY_NAME,
  SUPERSEDED_SELF_REGISTRY_NAME,
} from "../scripts/comparison-registry.mjs"

const COMPETITOR_ONE = "io.github.example/discord-one"
const COMPETITOR_TWO = "ai.smithery/discord-two"
const DIRECT = "io.github.cappyeo/discord-mcp"
const VERSION_ONE = "1.2.3"
const VERSION_TWO = "2.0.0-beta.1"

function comparisonMatrix(rows, followUps = []) {
  return [
    "## Head-to-head matrix",
    "",
    "| Aggregate operator outcome | GuildControl MCP | Peer 1.0.0 |",
    "| --- | --- | --- |",
    ...rows,
    "",
    "## Narrower competitor leads and product gaps",
    "",
    "| Outcome to improve | Next action |",
    "| --- | --- |",
    ...followUps,
  ].join("\n")
}

test("comparison scoring permits competitor leads and shared coverage without prescribing a winner", () => {
  const markdown = comparisonMatrix([
    "| Durable background delivery | Partial | **Lead** |",
    "| Scoped reads | Covered | Covered |",
    "| Reviewed exact changes | **Lead** | Partial |",
  ], [
    "| Durable background delivery | Test missed-event recovery. |",
    "| Scoped reads | Compare how scope is diagnosed. |",
  ])
  assert.doesNotThrow(() => assertComparisonMatrix(markdown))
  assert.throws(() => assertComparisonMatrix(markdown.replace("| Scoped reads | Compare how scope is diagnosed. |", "")), /TODO/u)
})

test("public comparison checks the exact peer release, task, and ratings against the audit", () => {
  const audit = comparisonMatrix(["| Scoped reads | **Lead** | Not demonstrated |"])
  const guide = [
    "## Feature comparison",
    "| What you want to do | GuildControl MCP | [Peer 1.0.0](https://example.com/tag) |",
    "| --- | --- | --- |",
    "| Read one channel <!-- Scoped reads --> | **Lead** | Unverified |",
  ].join("\n")
  assert.doesNotThrow(() => assertComparisonMatrix(audit, guide))
  assert.throws(() => assertComparisonMatrix(audit, guide.replace("1.0.0", "1.0.1")), /release/u)
  assert.throws(() => assertComparisonMatrix(audit, guide.replace("Unverified", "Partial")), /rating/u)
  assert.throws(() => assertComparisonMatrix(audit, guide.replace("Scoped reads", "Other task")), /outcome/u)

  for (const malformed of ["<!-- Scoped reads", "<!-- Scoped reads --> extra", "<!-- Scoped reads --> <!-- Scoped reads -->", "<!-- Scoped\nreads -->"]) {
    assert.throws(() => assertComparisonMatrix(audit, guide.replace("<!-- Scoped reads -->", malformed)), /outcome marker/u)
  }

  const shared = comparisonMatrix(["| Scoped reads | Covered | Not demonstrated |"], ["| Scoped reads | Check how scope is diagnosed. |"])
  assert.throws(() => assertComparisonMatrix(shared, guide.replace("**Lead**", "Covered")), /public comparison TODO/u)
  assert.doesNotThrow(() => assertComparisonMatrix(shared, guide.replace("**Lead**", "Covered (TODO: check scope diagnostics)")))
})

test("comparison scoring rejects incomplete, duplicate, and unknown classifications", () => {
  assert.throws(
    () => assertComparisonMatrix(comparisonMatrix(["| Reads | Covered |"])),
    /column/u,
  )
  assert.throws(
    () => assertComparisonMatrix(comparisonMatrix([
      "| Reads | Covered | Partial |",
      "| Reads | **Lead** | Partial |",
    ])),
    /duplicate outcome/u,
  )
  assert.throws(
    () => assertComparisonMatrix(comparisonMatrix(["| Reads | Best | Partial |"])),
    /classification/u,
  )
  assert.throws(
    () => assertComparisonMatrix(comparisonMatrix(["| Reads | Covered | |"])),
    /classification/u,
  )
})

function registryEntry(name, version) {
  return {
    _meta: {
      "io.modelcontextprotocol.registry/official": {
        isLatest: true,
      },
    },
    server: { name, version },
  }
}

function registryPage(entries, nextCursor = null) {
  return {
    metadata: { nextCursor },
    servers: entries,
  }
}

test("comparison evidence links are HTTPS, normalized, and unique", () => {
  assert.deepEqual(comparisonExternalLinks([
    `[one](${registryVersionUrl(DIRECT, VERSION_ONE)}#fragment)`,
    `[duplicate](${registryVersionUrl(DIRECT, VERSION_ONE)})`,
    "[source](https://github.com/cappyeo/discord-mcp)",
  ].join("\n")), [
    "https://github.com/cappyeo/discord-mcp",
    registryVersionUrl(DIRECT, VERSION_ONE),
  ])
  assert.throws(
    () => comparisonExternalLinks("[unsafe](http://example.com)"),
    /must use HTTPS/u,
  )
})

test("probes include direct peer and platform evidence without depending on adjacent or historical projects", () => {
  const required = [
    "https://docs.discord.com/developers/reference",
    "https://github.com/PaSympa/discord-mcp/tree/v2.7.1",
    "https://raw.githubusercontent.com/pr5ias/discord-server-mcp/main/src/tools.js",
    "https://registry.npmjs.org/@orygn%2Fdiscord-mcp/2.3.0",
  ]
  const adjacent = [
    "https://github.com/PaSympa/discord-mcp-helper",
    "https://github.com/hypark5540/discord-mcp/tree/v0.1.1",
    "https://github.com/another/discord-mcp",
    registryVersionUrl(COMPETITOR_TWO, VERSION_TWO),
    "https://registry.npmjs.org/discord-server-mcp-other/1.0.0",
  ]
  const markdown = [...required, ...adjacent].map((link) => `[source](${link})`).join("\n")
  assert.deepEqual(comparisonExternalLinks(markdown), required)
})

test("only the audited release table can supply a direct competitor's exact record", () => {
  const audit = readFileSync(new URL("../../maintainers/comparison-audit.md", import.meta.url), "utf8")
  const row = audit.split("\n").find((line) => line.startsWith("| Cappyeo | [") && line.includes("/versions/"))
  assert.ok(row)
  assert.doesNotThrow(() => comparisonRegistryRecords(audit))
  const withoutRow = audit.replace(row, "")
  assert.throws(() => comparisonRegistryRecords(`${row}\n${withoutRow}`), /cappyeo/u)
  assert.throws(() => comparisonRegistryRecords(withoutRow.replace("## Maintenance rule", `${row}\n## Maintenance rule`)), /cappyeo/u)
  assert.throws(() => comparisonRegistryRecords(audit.replace(row, `${row}\n${row}`)), /duplicate/iu)
})

test("Registry URLs bind the complete latest Discord query and exact version records", () => {
  assert.equal(
    registrySearchUrl(),
    "https://registry.modelcontextprotocol.io/v0.1/servers?search=discord&version=latest&limit=100",
  )
  assert.equal(
    registrySearchUrl("next-cursor"),
    "https://registry.modelcontextprotocol.io/v0.1/servers?search=discord&version=latest&limit=100&cursor=next-cursor",
  )
  assert.equal(
    registryVersionUrl(COMPETITOR_ONE, VERSION_ONE),
    "https://registry.modelcontextprotocol.io/v0.1/servers/io.github.example%2Fdiscord-one/versions/1.2.3",
  )
  assert.equal(
    registryVersionUrl(COMPETITOR_ONE, "release 1"),
    "https://registry.modelcontextprotocol.io/v0.1/servers/io.github.example%2Fdiscord-one/versions/release%201",
  )
})

test("Registry pages project strict latest records and competitors exclude every project identity", () => {
  assert.equal(projectRegistryPage({
    metadata: { count: 1 },
    servers: [registryEntry(SELF_REGISTRY_NAME, "0.1.1")],
  }).nextCursor, null)
  const pages = [
    projectRegistryPage(registryPage([
      registryEntry(COMPETITOR_ONE, VERSION_ONE),
      registryEntry(SELF_REGISTRY_NAME, "0.1.1"),
      registryEntry(SUPERSEDED_SELF_REGISTRY_NAME, "0.1.1"),
    ], "page-two")),
    projectRegistryPage(registryPage([
      registryEntry(COMPETITOR_TWO, VERSION_TWO),
    ])),
  ]
  assert.deepEqual(collectRegistryMatches(pages), [
    { name: COMPETITOR_TWO, version: VERSION_TWO },
    { name: COMPETITOR_ONE, version: VERSION_ONE },
  ])
})

test("Registry pagination follows each bounded cursor exactly once", async () => {
  const urls = []
  const pages = await loadCurrentRegistryPages(async (url) => {
    urls.push(url)
    return urls.length === 1
      ? registryPage([registryEntry(SELF_REGISTRY_NAME, "0.1.1")], "page-two")
      : registryPage([registryEntry(COMPETITOR_ONE, VERSION_ONE)])
  })
  assert.equal(pages.length, 2)
  assert.deepEqual(urls, [
    registrySearchUrl(),
    registrySearchUrl("page-two"),
  ])

  await assert.rejects(
    loadCurrentRegistryPages(async () => registryPage([], "repeated")),
    /repeated a pagination cursor/u,
  )
})

test("Registry loader records only successfully checked search URLs for link reuse", async () => {
  const verifiedSearchUrls = new Set()
  const searchUrl = registrySearchUrl()
  const versionUrl = registryVersionUrl(COMPETITOR_ONE, VERSION_ONE)
  await loadCurrentRegistryPages(async () => registryPage([
    registryEntry(SELF_REGISTRY_NAME, "0.1.1"),
    registryEntry(COMPETITOR_ONE, VERSION_ONE),
  ]), verifiedSearchUrls)

  assert.deepEqual([...verifiedSearchUrls], [searchUrl])
  assert.deepEqual([searchUrl, versionUrl].filter((url) => !verifiedSearchUrls.has(url)), [versionUrl])

  const failedSearchUrls = new Set()
  await assert.rejects(
    loadCurrentRegistryPages(async () => registryPage([{
      ...registryEntry(COMPETITOR_ONE, VERSION_ONE),
      _meta: { "io.modelcontextprotocol.registry/official": { isLatest: false } },
    }]), failedSearchUrls),
    /non-latest/u,
  )
  assert.deepEqual([...failedSearchUrls], [])
})

test("Registry projection rejects malformed, non-latest, and duplicate evidence", () => {
  assert.throws(() => projectRegistryPage(null), /response is invalid/u)
  assert.throws(
    () => projectRegistryPage(registryPage([
      {
        ...registryEntry(COMPETITOR_ONE, VERSION_ONE),
        _meta: {
          "io.modelcontextprotocol.registry/official": { isLatest: false },
        },
      },
    ])),
    /non-latest/u,
  )
  const duplicatePage = projectRegistryPage(registryPage([
    registryEntry(COMPETITOR_ONE, VERSION_ONE),
    registryEntry(COMPETITOR_ONE, VERSION_ONE),
    registryEntry(SELF_REGISTRY_NAME, "0.1.1"),
  ]))
  assert.throws(
    () => collectRegistryMatches([duplicatePage]),
    /duplicate server/u,
  )
  assert.throws(
    () => collectRegistryMatches([
      projectRegistryPage(registryPage([registryEntry(COMPETITOR_ONE, VERSION_ONE)])),
    ]),
    (error) => {
      assert.equal(error.message, `MCP Registry latest search omitted ${SELF_REGISTRY_NAME}`)
      return true
    },
  )
})

test("new, updated, and retired non-peers are notices even when a name resembles a peer", () => {
  const historical = "io.github.hypark5540/discord-mcp"
  const inventory = new Map([
    [DIRECT, registryVersionUrl(DIRECT, VERSION_ONE)],
    [COMPETITOR_TWO, registryVersionUrl(COMPETITOR_TWO, VERSION_ONE)],
    [historical, registryVersionUrl(historical, "0.1.1")],
  ])
  const notices = []
  const coverage = assertComparisonRegistryCoverage(inventory, [
    { name: DIRECT, version: VERSION_ONE },
    { name: COMPETITOR_TWO, version: VERSION_TWO },
    { name: "io.github.cappyeo/discord-mcp-helper", version: "0.2.0" },
  ], (message) => notices.push(message))
  assert.equal(coverage.competitorCount, 1)
  assert.equal(notices.length, 3)
  assert.match(notices.join("\n"), /discord-two.*2\.0\.0-beta\.1/u)
  assert.match(notices.join("\n"), /hypark5540/u)
  assert.match(notices.join("\n"), /discord-mcp-helper/u)
})

test("direct releases block on version changes or disappearance while discovery remains visible", () => {
  const inventory = new Map([[DIRECT, registryVersionUrl(DIRECT, VERSION_ONE)]])
  const other = { name: COMPETITOR_TWO, version: VERSION_ONE }
  for (const current of [[other], [other, { name: DIRECT, version: VERSION_TWO }]]) {
    const notices = []
    assert.throws(() => assertComparisonRegistryCoverage(inventory, current, (message) => notices.push(message)), (error) => {
      assert.match(error.message, /cappyeo.*1\.2\.3/u)
      assert.match(error.message, current.length === 1 ? /missing/iu : /2\.0\.0-beta\.1/u)
      assert.doesNotMatch(error.message, /discord-two/u)
      return true
    })
    assert.equal(notices.length, 1)
  }
})
