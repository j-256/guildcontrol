import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import test from "node:test"
import { normalizeMemberExportRequest } from "../src/member-export.js"
import { buildMemberExportArtifact, serializeMemberExportDocument } from "../src/member-export-artifact.js"
import { validateMemberExportResult } from "../src/member-export-mcp-contract.js"
import { GuildMemberExportService } from "../src/member-export-service.js"

test("canonical artifact matches caller serialization, pins, selection, metadata and complete wire budget", async () => {
  const outputMaxBytes = 65536
  const request = normalizeMemberExportRequest({ guildId: "3", afterUserId: "5", maxBytes: 2097152 })
  const service = new GuildMemberExportService({
    policy: { assertGuildAllowed() {}, assertMemberDirectoryAllowed() {} },
    outputMaxBytes,
    async listGuildMemberExportPage() {
      return Array.from(
        { length: 1000 },
        (_, i) => ({
          userId: String(i + 6),
          roleIds: ["2", "10"],
          bot: false,
          pending: null,
          joinedAt: { state: "unreported" as const },
          timeoutUntil: { state: "reported" as const, value: null },
        }),
      )
    },
  })
  const result = await service.collect("1", "2", request)
  const expected = { applicationId: "1", botUserId: "2", request, outputMaxBytes }
  const artifact = result.artifact!
  const bytes = JSON.stringify(artifact.document)
  assert.equal(serializeMemberExportDocument(artifact.document), bytes)
  assert.equal(artifact.byteLength, Buffer.byteLength(bytes))
  assert.equal(artifact.digest, "sha256:" + createHash("sha256").update(bytes).digest("hex"))
  assert.deepEqual(buildMemberExportArtifact(artifact.document), artifact)
  assert.deepEqual(validateMemberExportResult(result, expected), result)
  assert.equal(result.coverage.state, "byte-limit")
  assert.ok(artifact.byteLength <= result.limits.effectiveMaxBytes)
  assert.ok(
    Buffer.byteLength(
      JSON.stringify({
        content: [{ type: "text", text: "Check coverage before retaining or continuing this member export." }],
        structuredContent: result,
      }),
    ) <= outputMaxBytes,
  )
  for (
    const raw of [
      { ...result, guildId: "4" },
      { ...result, status: "ok" },
      { ...result, artifact: null },
      { ...result, coverage: { ...result.coverage, nextAfterUserId: "5" } },
      { ...result, artifact: { ...artifact, digest: "sha256:" + "0".repeat(64) } },
      { ...result, artifact: { ...artifact, document: { ...artifact.document, warnings: [] } } },
    ]
  ) {
    assert.throws(() => validateMemberExportResult(raw, expected))
  }
  assert.throws(() => validateMemberExportResult(result, { ...expected, outputMaxBytes: 131072 }))
})

test("valid fingerprints cannot excuse a contradictory identity marker, impossible coverage, or noncanonical role order", async () => {
  const request = normalizeMemberExportRequest({ guildId: "3" })
  const expected = { applicationId: "1", botUserId: "2", request, outputMaxBytes: 65536 }
  const service = new GuildMemberExportService({
    policy: { assertGuildAllowed() {}, assertMemberDirectoryAllowed() {} },
    outputMaxBytes: expected.outputMaxBytes,
    async listGuildMemberExportPage() {
      return [{
        userId: "2",
        roleIds: ["2", "10"],
        bot: null,
        joinedAt: { state: "unreported" },
        pending: null,
        timeoutUntil: { state: "unreported" },
      }]
    },
  })
  const base = await service.collect("1", "2", request)
  for (const fault of ["pinned-bot", "role-order", "page-count", "byte-limit", "metadata", "extra"]) {
    const result = structuredClone(base), artifact = result.artifact!, doc = artifact.document
    if (fault === "pinned-bot") doc.members[0]!.bot = false
    if (fault === "role-order") doc.members[0]!.roleIds = ["10", "2"]
    if (fault === "page-count") doc.coverage.pagesAccepted = result.coverage.pagesAccepted = 0
    if (fault === "byte-limit") {
      doc.coverage.state = result.coverage.state = "byte-limit"
      doc.coverage.nextAfterUserId = result.coverage.nextAfterUserId = "2"
      doc.status = result.status = "partial"
    }
    if (fault === "metadata") doc.coverage.exportedMembers = 0
    if (fault === "extra") Object.assign(doc.members[0]!, { username: "private" })
    const json = JSON.stringify(doc)
    artifact.byteLength = Buffer.byteLength(json)
    artifact.digest = "sha256:" + createHash("sha256").update(json).digest("hex")
    assert.throws(() => validateMemberExportResult(result, expected), /member export result/i)
    assert.throws(() => buildMemberExportArtifact(doc), /member export document/i)
  }
})
