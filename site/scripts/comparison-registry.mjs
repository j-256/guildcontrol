import assert from "node:assert/strict"

export const COMPARISON_AUDIT_PATH = "maintainers/comparison-audit.md"
export const COMPARISON_AUDIT_URL = `https://github.com/j-256/guildcontrol/blob/main/${COMPARISON_AUDIT_PATH}`
export const MCP_REGISTRY_ORIGIN = "https://registry.modelcontextprotocol.io"
export const SELF_REGISTRY_NAME = "app.lasers.guildcontrol/discord"
export const SUPERSEDED_SELF_REGISTRY_NAME = [
  "io.github.j-256",
  ["discord", "mcp"].join("-"),
].join("/")
export const SELF_REGISTRY_NAMES = Object.freeze([
  SELF_REGISTRY_NAME,
  SUPERSEDED_SELF_REGISTRY_NAME,
])

// Each reviewed repository identifies an exact io.github Registry name and its package evidence
const DIRECT_REPOSITORIES = Object.freeze({
  "cappyeo/discord-mcp": [],
  "jaimenbell/discord-mcp": ["https://pypi.org/project/jaimenbell-discord-mcp/"],
  "Oratorian/discord-node-mcp": [],
  "OrygnsCode/discord-mcp": [
    "https://hub.docker.com/v2/repositories/orygn/discord-mcp/",
    "https://registry.npmjs.org/@orygn%2Fdiscord-mcp/",
  ],
  "PaSympa/discord-mcp": [
    "https://hub.docker.com/v2/repositories/pasympa/discord-mcp/",
    "https://registry.npmjs.org/@pasympa%2Fdiscord-mcp/",
  ],
  "pr5ias/discord-server-mcp": ["https://registry.npmjs.org/discord-server-mcp/"],
  "qungtai/discord-mcp": [],
  "TheStreamCode/discord-management-mcp": [
    "https://registry.npmjs.org/discord-management-mcp/",
    "https://registry.npmjs.org/-/npm/v1/attestations/discord-management-mcp@",
  ],
  "willuhmjs/discord-mcp": [],
})
const DIRECT_REGISTRY_NAMES = new Set(Object.keys(DIRECT_REPOSITORIES).map((repository) => `io.github.${repository}`))
const EVIDENCE_PREFIXES = Object.freeze([
  ...Object.entries(DIRECT_REPOSITORIES).flatMap(([repository, packages]) => [
    `https://github.com/${repository}/`,
    `https://raw.githubusercontent.com/${repository}/`,
    ...packages,
  ]),
  "https://github.com/j-256/guildcontrol/",
  "https://docs.guildcontrol.lasers.app/",
  "https://docs.discord.com/",
  "https://modelcontextprotocol.io/specification/",
])

const LATEST_METADATA_KEY = "io.modelcontextprotocol.registry/official"
const MAXIMUM_PAGE_RESULTS = 100
const MAXIMUM_PAGES = 10
const MAXIMUM_CURSOR_CHARACTERS = 2_048
const MAXIMUM_SERVER_NAME_CHARACTERS = 200
const MAXIMUM_VERSION_CHARACTERS = 255
const REGISTRY_SERVER_NAME = /^[A-Za-z0-9.-]+\/[A-Za-z0-9._-]+$/u
const COMPARISON_CLASSIFICATIONS = new Set([
  "Lead", "Covered", "Partial", "Not demonstrated", "Different fit", "Not auditable",
])

export function assertComparisonMatrix(markdown, operatorGuide) {
  const matrix = markdown.split("## Head-to-head matrix\n", 2)[1]
    ?.split("\n## Narrower competitor leads and product gaps", 1)[0]
  assert.ok(matrix, "Comparison matrix is missing")
  const rows = matrix.split("\n").filter((line) => line.startsWith("| "))
    .map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()))
  const header = rows[0]
  assert.ok(header?.length >= 3, "Comparison matrix lacks competitor columns")
  assert.equal(header[0], "Aggregate operator outcome", "Comparison matrix outcome header is invalid")
  assert.equal(header[1], "GuildControl MCP", "Comparison matrix project header is invalid")
  assert.equal(new Set(header).size, header.length, "Comparison matrix contains duplicate columns")
  assert.ok(rows.length > 2, "Comparison matrix has no scored outcomes")
  assert.ok(rows[1].length === header.length && rows[1].every((cell) => cell === "---"), "Comparison matrix separator columns are invalid")
  const outcomes = new Map()
  for (const row of rows.slice(2)) {
    assert.equal(row.length, header.length, "Comparison matrix row has incomplete columns")
    assert.ok(row[0], "Comparison matrix outcome is empty")
    assert.ok(!outcomes.has(row[0]), "Comparison matrix contains a duplicate outcome")
    outcomes.set(row[0], row)
    for (const cell of row.slice(1)) {
      assert.ok(COMPARISON_CLASSIFICATIONS.has(cell.replaceAll("**", "")), `Comparison matrix classification is invalid: ${cell}`)
    }
  }

  const followUps = markdown.split("| Outcome to improve | Next action |\n")[1]?.split("\n\n", 1)[0] ?? ""
  const tasks = followUps.split("\n").slice(1).map((line) => {
    const [outcome, action] = line.split("|").slice(1, -1).map((cell) => cell.trim())
    assert.ok(action, `Missing comparison TODO for ${outcome}`)
    return outcome
  })
  const nonLeading = rows.slice(2).filter((row) => row[1].replaceAll("**", "") !== "Lead")
  assert.deepEqual(tasks.sort(), nonLeading.map((row) => row[0]).sort(), "Each non-leading outcome needs one comparison TODO")

  if (operatorGuide !== undefined) assertOperatorRatings(operatorGuide, header, outcomes)
}

function assertOperatorRatings(operatorGuide, header, outcomes) {
  const markerEnd = " -->"
  const seen = new Set()
  let columns
  const section = operatorGuide.split("## Feature comparison\n")[1]?.split("\n## ", 1)[0]
  assert.ok(section, "Public feature comparison is missing")
  for (const line of section.split("\n")) {
    if (!line.startsWith("| ") || line.startsWith("| ---")) continue
    const cells = line.split("|").slice(1, -1).map((cell) => cell.trim())
    if (cells[0] === "What you want to do") {
      columns = cells.slice(1).map((cell) => header.indexOf(cell.replace(/\[([^\]]+)\]\([^)]+\)/gu, "$1")))
      assert.ok(columns[0] === 1 && columns.every((index) => index > 0), "Unknown public comparison column or release")
      assert.ok(columns.length > 1 && new Set(columns).size === columns.length, "Public comparison needs distinct peer columns")
      continue
    }
    const marker = cells[0]?.split("<!-- ")
    assert.ok(marker?.length === 2 && marker[1].endsWith(markerEnd), "Expected one complete comparison outcome marker at the end of the cell")
    const key = marker[1].slice(0, -markerEnd.length)
    const audited = outcomes.get(key)
    assert.ok(columns && audited && !seen.has(key), `Unknown or repeated public comparison outcome: ${key}`)
    seen.add(key)
    const expected = columns.map((column) => audited[column].replaceAll("**", "").replace("Not demonstrated", "Unverified"))
    const ratings = cells.slice(1).map((cell) => cell.replaceAll("**", ""))
    if (expected[0] !== "Lead") {
      const todo = ratings[0]?.match(/^(.+) \(TODO: (.+)\)$/u)
      assert.ok(todo?.[2]?.trim(), `Missing public comparison TODO for ${key}`)
      ratings[0] = todo[1]
    }
    assert.deepEqual(ratings, expected, `Public comparison rating differs for ${key}`)
  }
  assert.equal(seen.size, outcomes.size, "Public comparison is missing an audited outcome")
}

function strictRecord(value, description) {
  assert.ok(value && typeof value === "object" && !Array.isArray(value), description)
  return value
}

function characterCount(value) {
  return [...value].length
}

function validUnicode(value) {
  try {
    encodeURIComponent(value)
    return true
  } catch {
    return false
  }
}

function exactText(value, pattern, maximumCharacters, description) {
  assert.equal(typeof value, "string", description)
  const characters = characterCount(value)
  assert.ok(
    characters > 0
      && characters <= maximumCharacters
      && validUnicode(value),
    description,
  )
  if (pattern !== null) assert.match(value, pattern, description)
  return value
}

function normalizedExternalLinks(markdown) {
  assert.equal(typeof markdown, "string", "Comparison Markdown must be text")
  assert.doesNotMatch(markdown, /\]\(http:\/\//u, "Comparison evidence links must use HTTPS")
  return [...markdown.matchAll(/!?\[[^\]]*\]\((https:\/\/[^)\s]+)(?:\s+["'][^"']*["'])?\)/gu)]
    .map((match) => new URL(match[1]))
    .map((url) => {
      url.hash = ""
      return url.href
    })
}

function registryVersionName(link) {
  const url = new URL(link)
  if (url.origin !== MCP_REGISTRY_ORIGIN) return null
  const match = url.pathname.match(/^\/v0\.1\/servers\/([^/]+)\/versions\/([^/]+)$/u)
  if (!match) return null
  const name = decodeURIComponent(match[1])
  assert.equal(link, registryVersionUrl(name, decodeURIComponent(match[2])), "Invalid Registry version link")
  return name
}

function requiredEvidence(link) {
  if (link === registrySearchUrl() || DIRECT_REGISTRY_NAMES.has(registryVersionName(link))) return true
  const url = new URL(link)
  const path = `${url.origin}${url.pathname}/`
  return EVIDENCE_PREFIXES.some((prefix) => path.startsWith(prefix))
}

export function comparisonExternalLinks(markdown) {
  const links = normalizedExternalLinks(markdown)
  const evidence = [...new Set(links.filter(requiredEvidence))]
  assert.ok(evidence.length > 0, "Comparison contains no direct evidence links")
  return evidence.sort()
}

export function comparisonRegistryRecords(markdown) {
  assert.equal(typeof markdown, "string", "Comparison Markdown must be text")
  const startHeading = "## Audited releases and source limits"
  const adjacentHeading = "## Registry matches outside the scored local comparison"
  const endHeading = "## Maintenance rule"
  const start = markdown.indexOf(startHeading)
  const adjacent = markdown.indexOf(adjacentHeading)
  const end = markdown.indexOf(endHeading)
  assert.ok(start >= 0 && adjacent > start && end > adjacent, "Comparison Registry classification sections are invalid")
  const records = new Map()
  for (const [from, to] of [[start, adjacent], [adjacent, end]]) {
    const rows = markdown.slice(from, to).split("\n").filter((line) => line.startsWith("| "))
    for (const link of normalizedExternalLinks(rows.join("\n"))) {
      const name = registryVersionName(link)
      if (!name) continue
      assert.ok(!records.has(name), `Duplicate Registry classification for ${name}`)
      records.set(name, link)
    }
    if (from === start) {
      for (const name of DIRECT_REGISTRY_NAMES) {
        assert.ok(records.has(name), `Audited releases lack a Registry record for ${name}`)
      }
    }
  }
  return records
}

export function registrySearchUrl(cursor = null) {
  const url = new URL("/v0.1/servers", MCP_REGISTRY_ORIGIN)
  url.searchParams.set("search", "discord")
  url.searchParams.set("version", "latest")
  url.searchParams.set("limit", String(MAXIMUM_PAGE_RESULTS))
  if (cursor !== null) {
    url.searchParams.set(
      "cursor",
      exactText(cursor, null, MAXIMUM_CURSOR_CHARACTERS, "MCP Registry cursor is invalid"),
    )
  }
  return url.href
}

export function registryVersionUrl(name, version) {
  const normalizedName = exactText(
    name,
    REGISTRY_SERVER_NAME,
    MAXIMUM_SERVER_NAME_CHARACTERS,
    "MCP Registry server name is invalid",
  )
  const normalizedVersion = exactText(
    version,
    null,
    MAXIMUM_VERSION_CHARACTERS,
    "MCP Registry server version is invalid",
  )
  return `${MCP_REGISTRY_ORIGIN}/v0.1/servers/${encodeURIComponent(normalizedName)}/versions/${encodeURIComponent(normalizedVersion)}`
}

export function projectRegistryPage(value) {
  const page = strictRecord(value, "MCP Registry response is invalid")
  assert.ok(Array.isArray(page.servers), "MCP Registry response lacks a server list")
  assert.ok(page.servers.length <= MAXIMUM_PAGE_RESULTS, "MCP Registry response exceeds its requested page bound")
  const metadata = strictRecord(page.metadata, "MCP Registry response lacks pagination metadata")
  const nextCursor = Object.hasOwn(metadata, "nextCursor") ? metadata.nextCursor : null
  if (nextCursor !== null) {
    exactText(
      nextCursor,
      null,
      MAXIMUM_CURSOR_CHARACTERS,
      "MCP Registry response has an invalid next cursor",
    )
  }
  const records = page.servers.map((valueEntry) => {
    const entry = strictRecord(valueEntry, "MCP Registry server entry is invalid")
    const server = strictRecord(entry.server, "MCP Registry server metadata is invalid")
    const official = strictRecord(
      entry._meta?.[LATEST_METADATA_KEY],
      "MCP Registry server entry lacks official metadata",
    )
    assert.equal(official.isLatest, true, "MCP Registry latest search returned a non-latest entry")
    const name = exactText(
      server.name,
      REGISTRY_SERVER_NAME,
      MAXIMUM_SERVER_NAME_CHARACTERS,
      "MCP Registry server name is invalid",
    )
    const version = exactText(
      server.version,
      null,
      MAXIMUM_VERSION_CHARACTERS,
      "MCP Registry server version is invalid",
    )
    return Object.freeze({ name, version })
  })
  return Object.freeze({ nextCursor, records: Object.freeze(records) })
}

export async function loadCurrentRegistryPages(fetchPage, verifiedSearchUrls = new Set()) {
  assert.equal(typeof fetchPage, "function", "MCP Registry page loader is invalid")
  assert.ok(verifiedSearchUrls instanceof Set, "MCP Registry verified URL set is invalid")
  const pages = []
  const cursors = new Set()
  let cursor = null
  for (let pageNumber = 0; pageNumber < MAXIMUM_PAGES; pageNumber += 1) {
    const url = registrySearchUrl(cursor)
    const page = projectRegistryPage(await fetchPage(url))
    pages.push(page)
    verifiedSearchUrls.add(url)
    if (page.nextCursor === null) return Object.freeze(pages)
    assert.ok(
      !cursors.has(page.nextCursor),
      "MCP Registry latest search repeated a pagination cursor",
    )
    cursors.add(page.nextCursor)
    cursor = page.nextCursor
  }
  throw new Error("MCP Registry latest search exceeded its page bound")
}

export function collectRegistryMatches(pages) {
  assert.ok(Array.isArray(pages) && pages.length > 0, "MCP Registry search returned no pages")
  assert.ok(pages.length <= MAXIMUM_PAGES, "MCP Registry search exceeded its page bound")
  for (const selfName of SELF_REGISTRY_NAMES) {
    exactText(
      selfName,
      REGISTRY_SERVER_NAME,
      MAXIMUM_SERVER_NAME_CHARACTERS,
      "Self MCP Registry server name is invalid",
    )
  }
  const byName = new Map()
  for (const pageValue of pages) {
    const page = strictRecord(pageValue, "Projected MCP Registry page is invalid")
    assert.ok(Array.isArray(page.records), "Projected MCP Registry page lacks records")
    for (const recordValue of page.records) {
      const record = strictRecord(recordValue, "Projected MCP Registry record is invalid")
      const name = exactText(
        record.name,
        REGISTRY_SERVER_NAME,
        MAXIMUM_SERVER_NAME_CHARACTERS,
        "MCP Registry server name is invalid",
      )
      const version = exactText(
        record.version,
        null,
        MAXIMUM_VERSION_CHARACTERS,
        "MCP Registry server version is invalid",
      )
      assert.ok(!byName.has(name), `MCP Registry latest search returned duplicate server ${name}`)
      byName.set(name, Object.freeze({ name, version }))
    }
  }
  assert.ok(byName.has(SELF_REGISTRY_NAME), `MCP Registry latest search omitted ${SELF_REGISTRY_NAME}`)
  for (const selfName of SELF_REGISTRY_NAMES) byName.delete(selfName)
  assert.ok(byName.size > 0, "MCP Registry latest search returned no other Discord matches")
  return Object.freeze([...byName.values()].sort((left, right) => left.name.localeCompare(right.name)))
}

export function assertComparisonRegistryCoverage(recorded, matches, reportDiscovery) {
  assert.ok(recorded instanceof Map && recorded.size > 0, "Comparison Registry inventory is invalid")
  assert.ok(Array.isArray(matches) && matches.length > 0, "MCP Registry search results are invalid")
  const current = new Map(matches.map(({ name, version }) => [name, registryVersionUrl(name, version)]))
  const failures = []
  let competitorCount = 0
  for (const name of [...new Set([...recorded.keys(), ...current.keys()])].sort()) {
    const direct = DIRECT_REGISTRY_NAMES.has(name)
    if (direct) competitorCount += 1
    const previous = recorded.get(name)
    const latest = current.get(name)
    if (previous === latest) continue
    const change = !previous ? `New record ${latest}`
      : !latest ? `Missing from search ${previous}`
        : `Updated from ${previous} to ${latest}`
    if (direct) failures.push(change)
    else reportDiscovery(change)
  }
  if (failures.length > 0) {
    throw new Error(`Direct competitor releases need review:\n${failures.join("\n")}`)
  }
  return Object.freeze({ competitorCount })
}
