import assert from "node:assert/strict"
import test from "node:test"
import { PassThrough } from "node:stream"
import { Client, ReadBuffer, serializeMessage, specTypeSchemas, withInputRequired, type Transport } from "@modelcontextprotocol/client"
import { readFile, rm } from "node:fs/promises"
import { join } from "node:path"
import { runGuildControlServer } from "../src/mcp.js"
import { ConnectorService } from "../src/service.js"
import { FileOperationStore } from "../src/operation-store.js"
import { ComponentMessageExecutionError } from "../src/errors.js"
import { createComponentMediaServiceFixture, componentMediaFixtureDirectory, componentMediaFileRequest, componentMediaFixtureIds } from "./component-media-fixture.js"
import { ScopePolicy } from "../src/policy.js"
import { loadFixtureConfig } from "./config-fixture.js"

const CHANNEL = "200000000000000001"
const TOKEN = "synthetic-component-media-protocol-token"
const originalFetch = globalThis.fetch
let globalCalls = 0
test.before(() => { globalThis.fetch = async () => { globalCalls++; throw Error("Unexpected global provider request") } })
test.after(() => { globalThis.fetch = originalFetch; assert.equal(globalCalls, 0) })

function transport(input: PassThrough, output: PassThrough): Transport {
  const reader = new ReadBuffer()
  const value: Transport = {
    async start() { output.on("data", chunk => { reader.append(chunk); for (;;) { const message = reader.readMessage(); if (message === null) break; value.onmessage?.(message) } }) },
    async send(message) { input.write(serializeMessage(message)) },
    async close() { input.end(); reader.clear(); value.onclose?.() },
  }
  return value
}
async function fixture(context: test.TestContext) {
  const config = loadFixtureConfig({ token: TOKEN, tools: { toolsets: ["interactions"] } })
  const calls: unknown[] = []
  const service = { describePolicy: () => new ScopePolicy(config).describe(), async planComponentMessage(value: unknown) { calls.push(value); throw Error("Synthetic backend intentionally unavailable") } } as unknown as ConnectorService
  const input = new PassThrough(), output = new PassThrough()
  const server = runGuildControlServer({ config, service, stdin: input, stdout: output, stderr: { write: () => true } })
  const client = new Client({ name: "component-media-protocol", version: "1.0.0" }, { capabilities: {}, versionNegotiation: { mode: { pin: "2026-07-28" } } })
  await client.connect(transport(input, output))
  context.after(async () => { await client.close(); await server.close() })
  return { client, calls }
}
function request() {
  return {
    layoutFormat: "media", action: "create", channelId: CHANNEL, operationKey: "component-media-protocol",
    notifyUserIds: [], notifyReplyAuthor: false,
    components: [
      { kind: "section", components: [{ kind: "text", content: "Reviewed section" }], accessory: { kind: "thumbnail", media: { kind: "attachment", ref: "photo" }, description: "Reviewed image", spoiler: false } },
      { kind: "media-gallery", items: [{ media: { kind: "remote", url: "https://approved.example/gallery.png" }, description: "Reviewed gallery image", spoiler: true }] },
      { kind: "file", media: { kind: "attachment", ref: "manual" }, spoiler: false },
    ],
    attachments: [
      { kind: "upload", ref: "photo", filePath: "/reviewed/photo.png", filename: "photo.png", description: "Attachment description" },
      { kind: "upload", ref: "manual", filePath: "/reviewed/manual.pdf", filename: "manual.pdf" },
    ],
  }
}

test("component media actual MCP advertises the explicit layout family and attachment lifecycle", async context => {
  const { client } = await fixture(context), tools = await client.listTools()
  for (const name of ["preview_component_layout", "plan_component_message", "execute_component_message", "verify_component_message"]) {
    const tool = tools.tools.find(row => row.name === name)
    assert.ok(tool)
    const schema = JSON.stringify(tool.inputSchema)
    assert.match(schema, /layoutFormat/u); assert.match(schema, /media-gallery/u); assert.match(schema, /thumbnail/u)
    if (name !== "preview_component_layout") { assert.match(schema, /attachments/u); assert.match(schema, /filePath/u) }
  }
})

test("component media actual MCP forwards complete mixed layout and owned-file selections", async context => {
  const { client, calls } = await fixture(context), value = request()
  const result = await client.callTool({ name: "plan_component_message", arguments: value })
  assert.equal(result.isError, true)
  assert.equal(calls.length, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), value)
  assert.doesNotMatch(JSON.stringify(result), /synthetic-component-media-protocol-token|Synthetic backend intentionally/u)
})

test("component media node kinds never alias unselected legacy layouts", async context => {
  const { client, calls } = await fixture(context), value = request()
  Reflect.deleteProperty(value, "layoutFormat")
  const result = await client.callTool({ name: "plan_component_message", arguments: value })
  assert.equal(result.isError, true); assert.equal(calls.length, 0)
})

function structured(result: unknown): Record<string, unknown> {
  assert.ok(result && typeof result === "object" && "structuredContent" in result, JSON.stringify(result))
  return result.structuredContent as Record<string, unknown>
}
function requestState(result: unknown): string {
  assert.ok(result && typeof result === "object" && "requestState" in result && typeof result.requestState === "string", JSON.stringify(result))
  return result.requestState
}
const APPROVAL = { action: "accept", content: { approve: true } }
function execute(client: Client, args: unknown, state?: string, response?: unknown) {
  return client.request({ method: "tools/call", params: { name: "execute_component_message", arguments: args as Record<string, unknown>, ...(state === undefined ? {} : { requestState: state }), ...(response === undefined ? {} : { inputResponses: { confirm_component_message: response } }) } }, withInputRequired(specTypeSchemas.CallToolResult), { allowInputRequired: true })
}
async function realFixture(context: test.TestContext, wrap?: (service: ConnectorService) => ConnectorService) {
  const directory = await componentMediaFixtureDirectory(context), f = createComponentMediaServiceFixture(directory)
  const config = { ...f.config, allowNativeInteractions: false, allowGateway: false, interactionMinWriteIntervalMs: 0, interactionMaxWritesPerMinute: 100 }
  const create = () => new ConnectorService({ config, client: f.client, activityStore: f.log, operationStore: new FileOperationStore(join(directory, "ops")), writeCoordinator: f.options.writeCoordinator!, componentMessageOptions: { clock: () => new Date("2026-01-02T03:04:05.000Z") } })
  const service = create(), input = new PassThrough(), output = new PassThrough()
  const server = runGuildControlServer({ config, service: wrap ? wrap(service) : service, stdin: input, stdout: output, stderr: { write: () => true }, requestStateKey: new Uint8Array(32).fill(73) })
  const client = new Client({ name: "component-media-real-protocol", version: "1.0.0" }, { capabilities: { elicitation: {} }, versionNegotiation: { mode: { pin: "2026-07-28" } } })
  await client.connect(transport(input, output))
  context.after(async () => { await client.close(); await server.close() })
  return { ...f, directory, config, service, create, client }
}

test("component media signed MCP uses real facade, owned upload, native multipart and durable proof", async context => {
  const f = await realFixture(context), value = componentMediaFileRequest(f.directory)
  const plan = await f.client.callTool({ name: "plan_component_message", arguments: { ...value } })
  assert.notEqual(plan.isError, true, JSON.stringify(plan)); assert.equal(structured(plan).layoutFormat, "media")
  const first = await execute(f.client, value)
  assert.equal(first.resultType, "input_required", JSON.stringify(first))
  const signed = JSON.parse(Buffer.from(requestState(first).split(".")[1]!, "base64url").toString()).p as Record<string, unknown>
  assert.deepEqual(Object.keys(signed).sort(), ["action", "guildId", "planDigest", "requestDigest"])
  assert.equal(signed.action, "component-media-message.v1"); assert.equal(signed.guildId, componentMediaFixtureIds.guildId)
  assert.doesNotMatch(JSON.stringify(signed), /Private|private\.txt|filePath|attachments|reviewed-media|input-private/u)
  assert.match(JSON.stringify(first), /private\.txt/u); assert.match(JSON.stringify(first), /remote bytes/iu)
  const completed = await execute(f.client, value, requestState(first), APPROVAL)
  assert.equal(structured(completed).status, "completed", JSON.stringify(completed)); assert.equal(f.mutations.length, 1); assert.equal(f.mutations[0]?.multipart, true)
  assert.doesNotMatch(JSON.stringify(completed), /Private|private\.txt|filePath|reviewed-media|input-private/u)
  const audit = await readFile(f.config.auditFile, "utf8")
  await rm(join(f.directory, "input-private.txt"))
  const verified = await f.client.callTool({ name: "verify_component_message", arguments: { ...value } })
  assert.equal(structured(verified).status, "verified", JSON.stringify(verified)); assert.equal(f.mutations.length, 1)
  assert.equal((await f.create().verifyComponentMessage(value)).status, "verified")
  assert.equal(await readFile(f.config.auditFile, "utf8"), audit)
})

test("component media signed review rejects changed file, layout, target and operation intent before execution", async context => {
  const f = await realFixture(context), value = componentMediaFileRequest(f.directory)
  const first = await execute(f.client, value), signed = requestState(first), before = f.calls()
  for (const changed of [
    { ...value, operationKey: "changed-media-operation" },
    { ...value, channelId: "200000000000000002" },
    { ...value, components: [{ kind: "text", content: "Changed reviewed text" }], attachments: [] },
    { ...value, attachments: [{ kind: "upload", ref: "Manual", filePath: join(f.directory, "changed-private.txt"), filename: "private.txt" }] },
  ]) {
    const invalid = await execute(f.client, changed, signed, APPROVAL)
    assert.equal(structured(invalid).status, "confirmation-invalid", JSON.stringify(invalid))
  }
  assert.equal(f.calls(), before); assert.equal(f.mutations.length, 0)
  assert.equal(structured(await execute(f.client, value, signed, { action: "decline" })).status, "confirmation-declined")
  assert.equal(f.mutations.length, 0)
})

test("component media MCP reviews retained files, removes the last attachment and leaves no-op keys unproven", async context => {
  const f = await realFixture(context), create = componentMediaFileRequest(f.directory)
  const first = await execute(f.client, create)
  assert.equal(structured(await execute(f.client, create, requestState(first), APPROVAL)).status, "completed")
  const edit = { layoutFormat: "media", action: "edit", channelId: componentMediaFixtureIds.channelId, messageId: componentMediaFixtureIds.messageId, operationKey: "media-retained-protocol", components: [{ kind: "file", media: { kind: "attachment", ref: "Manual" } }], attachments: [{ kind: "retain", ref: "Manual", attachmentId: componentMediaFixtureIds.attachmentId }], acknowledgeRemovedAttachmentIds: [] }
  const review = await execute(f.client, edit)
  assert.equal(review.resultType, "input_required", JSON.stringify(review))
  assert.equal(structured(await execute(f.client, edit, requestState(review), APPROVAL)).status, "completed")
  assert.equal(f.mutations.at(-1)?.multipart, false)
  const noop = { ...edit, operationKey: "media-noop-protocol" }
  const noWrite = await execute(f.client, noop)
  assert.equal(structured(noWrite).status, "already-current", JSON.stringify(noWrite)); assert.equal(f.mutations.length, 2)
  const unproven = structured(await f.client.callTool({ name: "verify_component_message", arguments: noop }))
  assert.equal(unproven.status, "not-found"); assert.equal(unproven.requestMatched, false); assert.equal(unproven.messageId, null)
  const remove = { ...edit, operationKey: "media-removal-protocol", components: [{ kind: "text", content: "File removed deliberately" }], attachments: [], acknowledgeRemovedAttachmentIds: [componentMediaFixtureIds.attachmentId] }
  const removal = await execute(f.client, remove)
  assert.equal(structured(await execute(f.client, remove, requestState(removal), APPROVAL)).status, "completed")
  assert.deepEqual(f.message()?.attachments, []); assert.equal(f.mutations.length, 3)
})

test("component media MCP preserves definite uncertain and audit failure outcomes without private diagnostics", async context => {
  for (const failure of ["definite", "uncertain", "pending-audit", "completed-audit"] as const) {
    const f = await realFixture(context), value = componentMediaFileRequest(f.directory), first = await execute(f.client, value)
    if (failure === "definite") f.setStatus(403)
    if (failure === "uncertain") f.setStatus(503)
    if (failure.endsWith("audit")) {
      const append = f.log.append.bind(f.log)
      f.log.append = async entry => {
        if (entry.status === (failure === "pending-audit" ? "pending" : "completed")) throw Error("private-audit-diagnostic-file-path")
        return append(entry)
      }
    }
    const result = await execute(f.client, value, requestState(first), APPROVAL), data = structured(result)
    if (failure === "uncertain") {
      assert.equal(data.status, "coordination-quarantined", JSON.stringify(result)); assert.equal(f.mutations.length, 1)
      assert.doesNotMatch(JSON.stringify(result), /private-provider|input-private/u)
      continue
    }
    assert.equal(data.status, failure === "definite" ? "component-message-failed" : failure === "pending-audit" ? "blocked-audit-failed" : "completed-audit-failed", JSON.stringify(result))
    const detail = (data.error as { result: { status: string } }).result
    assert.equal(detail.status, failure === "definite" ? "failed" : failure === "pending-audit" ? "blocked-audit-failed" : "completed-audit-failed", JSON.stringify(result))
    assert.equal(f.mutations.length, failure === "pending-audit" ? 0 : 1)
    assert.doesNotMatch(JSON.stringify(result), /private-audit|private-provider|input-private|Private alt|Private attachment/u)
  }
})

test("component media MCP rejects an unexpected nested plan field before signing review", async context => {
  const f = await realFixture(context, service => ({
    describePolicy: service.describePolicy.bind(service),
    async planComponentMessage(...args: Parameters<ConnectorService["planComponentMessage"]>) {
      const plan = await Reflect.apply(service.planComponentMessage, service, args) as unknown as Record<string, unknown>
      return { ...plan, target: { ...plan.target as object, privateExtraField: "private-plan-file-path" } }
    },
  }) as unknown as ConnectorService)
  const result = await execute(f.client, componentMediaFileRequest(f.directory))
  assert.equal("requestState" in result, false); assert.equal((result as { isError?: boolean }).isError, true)
  assert.doesNotMatch(JSON.stringify(result), /privateExtraField|private-plan-file-path/u); assert.equal(f.mutations.length, 0)
})

test("component media signed execution binds success and typed failure to the approved guild", async context => {
  const foreignGuild = "100000000000000002"
  for (const failure of [false, true]) {
    const f = await realFixture(context, service => ({
      describePolicy: service.describePolicy.bind(service),
      planComponentMessage: service.planComponentMessage.bind(service),
      async executeComponentMessage(...args: Parameters<ConnectorService["executeComponentMessage"]>) {
        try {
          const result = await Reflect.apply(service.executeComponentMessage, service, args)
          return { ...result, guildId: foreignGuild, url: `https://discord.com/channels/${foreignGuild}/${result.channelId}/${result.messageId}` }
        } catch (error) {
          assert.ok(error instanceof ComponentMessageExecutionError)
          throw new ComponentMessageExecutionError("private-foreign-guild-error", { ...error.result as object, guildId: foreignGuild })
        }
      },
    }) as unknown as ConnectorService)
    const value = componentMediaFileRequest(f.directory), review = await execute(f.client, value)
    if (failure) f.setStatus(403)
    const result = await execute(f.client, value, requestState(review), APPROVAL)
    assert.equal((result as { isError?: boolean }).isError, true); assert.equal(structured(result).status, "error")
    assert.doesNotMatch(JSON.stringify(result), /100000000000000002|private-foreign-guild-error/u)
    assert.equal(f.mutations.length, 1)
  }
})

test("an inconsistent already-current plan cannot authorize an unconfirmed media edit", async context => {
  for (const hideDifference of [false, true]) {
    let writes = 0, checks = 0
    const f = await realFixture(context, service => ({
      describePolicy: service.describePolicy.bind(service),
      async planComponentMessage(...args: Parameters<ConnectorService["planComponentMessage"]>) {
        const plan = await Reflect.apply(service.planComponentMessage, service, args) as unknown as import("../src/component-message-service.js").ComponentMediaMessagePlan
        return { ...plan, status: "already-current", writeRequired: false, current: { ...plan.current, layout: hideDifference ? plan.target.resolvedLayout.components : plan.current!.layout } }
      },
      async executeComponentMessage(...args: Parameters<ConnectorService["executeComponentMessage"]>) { writes++; return Reflect.apply(service.executeComponentMessage, service, args) },
      async executeComponentMediaNoWrite(...args: Parameters<ConnectorService["executeComponentMediaNoWrite"]>) { checks++; return service.executeComponentMediaNoWrite(...args) },
    }) as unknown as ConnectorService)
    const create = componentMediaFileRequest(f.directory)
    await f.service.executeComponentMessage(create, (await f.service.planComponentMessage(create)).digest)
    const audit = await readFile(f.config.auditFile, "utf8")
    const edit = { layoutFormat: "media", action: "edit", messageId: componentMediaFixtureIds.messageId, channelId: CHANNEL, operationKey: "inconsistent-edit-plan", components: [{ kind: "text", content: "Changed" }],
      attachments: [{ kind: "retain", ref: "Manual", attachmentId: componentMediaFixtureIds.attachmentId }], acknowledgeRemovedAttachmentIds: [] } as const
    const result = await execute(f.client, edit)
    assert.equal((result as { isError?: boolean }).isError, true)
    assert.equal(writes, 0); assert.equal(checks, hideDifference ? 1 : 0)
    assert.equal(f.mutations.length, 1); assert.equal(await readFile(f.config.auditFile, "utf8"), audit)
    assert.equal((await f.service.verifyComponentMessage(edit)).reason, "operation-not-found")
  }
})

test("typed media partial failures require complete status-specific evidence", async context => {
  let detail: Record<string, unknown> = {}
  const f = await realFixture(context, service => ({
    describePolicy: service.describePolicy.bind(service), planComponentMessage: service.planComponentMessage.bind(service),
    async executeComponentMessage(request: Parameters<ConnectorService["executeComponentMessage"]>[0], planDigest: string) {
      const plan = await service.planComponentMessage(request)
      throw new ComponentMessageExecutionError("private-diagnostic", { layoutFormat: "media", action: "create", activityId: "valid-activity", channelId: CHANNEL,
        guildId: componentMediaFixtureIds.guildId, operationKeyHash: plan.operationKeyHash, planDigest, schemaVersion: 1, ...detail })
    },
  }) as unknown as ConnectorService)
  const value = componentMediaFileRequest(f.directory), review = await execute(f.client, value)
  const messageId = componentMediaFixtureIds.messageId, url = `https://discord.com/channels/${componentMediaFixtureIds.guildId}/${CHANNEL}/${messageId}`
  const matched = { messageId, responseMatched: true, readbackMatched: true }
  const complete = { ...matched, url }
  const failure = { messageId: null, responseMatched: null, readbackMatched: null, error: "ComponentMessageEvidenceError", operationRecordError: null, activityRecordError: null }
  for (const fields of [
    ...["failed", "uncertain", "blocked-audit-failed"].map(status => ({
      ...failure, status, operationRecordError: "ComponentMessageEvidenceError", activityRecordError: "ActivityLogError",
    })),
    { ...complete, status: "completed-operation-record-failed" }, { ...complete, status: "completed-audit-failed" },
    { ...matched, status: "completed-audit-failed", activityRecordError: "ActivityLogError" },
    { ...failure, status: "uncertain", responseMatched: true }, { ...failure, status: "failed", operationRecordError: "ActivityLogError" },
    { ...failure, status: "blocked-audit-failed", error: "DiscordApiError.403.50013" }, { ...failure, status: "uncertain", messageId, url },
  ]) {
    detail = fields
    const result = await execute(f.client, value, requestState(review), APPROVAL)
    assert.equal(structured(result).status, "error", JSON.stringify(fields)); assert.doesNotMatch(JSON.stringify(result), /private-diagnostic/u)
  }
  for (const [fields, status] of [
    [{ ...failure, status: "failed", operationRecordError: null, activityRecordError: "ActivityLogError" }, "component-message-failed"],
    [{ ...failure, status: "blocked-audit-failed", operationRecordError: "OperationStoreError", activityRecordError: "ActivityLogError" }, "blocked-audit-failed"],
    [{ ...failure, status: "uncertain", operationRecordError: "OperationStoreError", activityRecordError: null }, "outcome-uncertain"],
    [{ ...failure, status: "uncertain" }, "outcome-uncertain"],
    [{ ...failure, messageId, status: "uncertain", responseMatched: true }, "outcome-uncertain"],
    [{ ...failure, ...matched, status: "uncertain", operationRecordError: "ComponentMessageEvidenceError" }, "outcome-uncertain"],
    [{ ...complete, status: "completed-operation-record-failed", operationRecordError: "OperationStoreError", activityRecordError: null }, "completed-operation-record-failed"],
    [{ ...complete, status: "completed-audit-failed", activityRecordError: "ActivityLogError" }, "completed-audit-failed"],
  ] as const) {
    detail = fields
    const result = await execute(f.client, value, requestState(review), APPROVAL)
    assert.equal(structured(result).status, status, JSON.stringify(fields))
  }
})

for (const difference of ["removed", "reordered", "mentions", "missing-no-write-port"] as const) test("unconfirmed media edit rejects " + difference, async context => {
  let writes = 0, checks = 0
  const f = await realFixture(context, service => ({
    describePolicy: service.describePolicy.bind(service),
    async planComponentMessage(...args: Parameters<ConnectorService["planComponentMessage"]>) {
      const plan = await Reflect.apply(service.planComponentMessage, service, args)
      return { ...plan, writeRequired: false, status: "already-current" }
    },
    async executeComponentMessage() { writes++; throw Error("Unconfirmed edit reached the write port") },
    ...(difference === "missing-no-write-port" ? {} : { async executeComponentMediaNoWrite() { checks++; throw Error("Invalid no-op reached the read port") } }),
  }) as unknown as ConnectorService)
  const content = "Hello <@" + componentMediaFixtureIds.ownerId + ">"
  const create = { layoutFormat: "media", action: "create", operationKey: "base-text-for-noop", channelId: CHANNEL, components: [{ kind: "text", content }] } as const
  await f.service.executeComponentMessage(create, (await f.service.planComponentMessage(create)).digest)
  const fileIds = [componentMediaFixtureIds.attachmentId, "400000000000000002"]
  const inventory = fileIds.map((id, index) => ({ id, filename: index + ".png", size: 4, proxy_url: "https://proxy.example/image.png", url: `https://cdn.discordapp.com/attachments/${CHANNEL}/${id}/${index}.png` }))
  f.setMessage({ ...f.message(), attachments: inventory, mentions: difference === "mentions" ? [{ id: componentMediaFixtureIds.ownerId, bot: false, username: "member" }] : [] })
  const keep = difference === "removed" ? fileIds.slice(1) : difference === "reordered" ? [...fileIds].reverse() : fileIds
  const edit = { ...create, action: "edit", operationKey: "unconfirmed-edit-" + difference, messageId: componentMediaFixtureIds.messageId,
    attachments: keep.map((attachmentId, index) => ({ kind: "retain" as const, ref: "File" + index, attachmentId })),
    acknowledgeRemovedAttachmentIds: difference === "removed" ? fileIds.slice(0, 1) : [] } as const
  const planned = await f.service.planComponentMessage(edit)
  assert.equal(planned.writeRequired, difference !== "missing-no-write-port")
  const audit = await readFile(f.config.auditFile, "utf8")
  const result = await execute(f.client, edit)
  assert.equal((result as { isError?: boolean }).isError, true)
  assert.equal(writes, 0); assert.equal(checks, 0); assert.equal(f.mutations.length, 1)
  assert.equal(await readFile(f.config.auditFile, "utf8"), audit)
  assert.equal(await f.store.get("component-message", planned.operationKeyHash), undefined)
})

test("definite media edit failure retains its exact target identity", async context => {
  const f = await realFixture(context), create = componentMediaFileRequest(f.directory)
  await f.service.executeComponentMessage(create, (await f.service.planComponentMessage(create)).digest)
  const edit = { layoutFormat: "media", action: "edit", operationKey: "definite-failed-media-edit", channelId: CHANNEL, messageId: componentMediaFixtureIds.messageId,
    components: [{ kind: "text", content: "Changed" }], attachments: [], acknowledgeRemovedAttachmentIds: [componentMediaFixtureIds.attachmentId] }
  const review = await execute(f.client, edit)
  f.setStatus(403)
  const result = structured(await execute(f.client, edit, requestState(review), APPROVAL))
  assert.equal(result.status, "component-message-failed")
  const detail = (result.error as { result: Record<string, unknown> }).result
  assert.equal(detail.messageId, componentMediaFixtureIds.messageId); assert.equal("url" in detail, false)
  assert.equal(f.mutations.length, 2)
})
