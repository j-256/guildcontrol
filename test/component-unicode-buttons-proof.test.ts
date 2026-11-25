import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { PassThrough } from "node:stream"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { Client, ReadBuffer, serializeMessage, specTypeSchemas, withInputRequired, type Transport } from "@modelcontextprotocol/client"
import { Ajv2020, type AnySchema } from "ajv/dist/2020.js"
import { compileComponentMediaLayout, normalizeComponentMediaIntent, snapshotComponentMediaResponse } from "../src/component-media-layout.js"
import { verifyComponentMediaSource, signComponentMediaButtons } from "../src/component-media-proof.js"
import type { ComponentMediaMessageRequest } from "../src/component-media-request.js"
import { WriteCoordinationQuarantinedError } from "../src/errors.js"
import { runGuildControlServer } from "../src/mcp.js"
import { operationKeyHash, FileOperationStore } from "../src/operation-store.js"
import { requestButtonVerificationKey } from "../src/request-button.js"
import { ConnectorService } from "../src/service.js"
import { createComponentMediaServiceFixture as fixture, componentMediaFixtureDirectory, componentMediaFileRequest, componentMediaFixtureIds } from "./component-media-fixture.js"

const { applicationId, botId, guildId, channelId, messageId, origin } = componentMediaFixtureIds
const ids = [applicationId, botId, "unknown"] as const
const originalGlyph = "🧭"
const changedGlyph = "🛑"
const submittedLink = { kind: "link-row", buttons: [{ url: origin + "/help", emoji: { kind: "unicode", name: originalGlyph }, disabled: true }] } as const

async function publicationFixture(context: test.TestContext) {
  const directory = await componentMediaFixtureDirectory(context)
  return { directory, ...withLinkOrigin(directory) }
}

function withLinkOrigin(directory: string, options?: Parameters<typeof fixture>[1]) {
  const f = fixture(directory, options)
  ;(f.config.componentLinkOrigins as Set<string>).add(origin)
  return f
}

function request(directory: string): ComponentMediaMessageRequest {
  const file = componentMediaFileRequest(directory)
  return { ...file, components: [submittedLink, ...file.components] }
}

function replaceGlyph(message: Record<string, unknown>) {
  const components = message.components as { components: { emoji: { name: string } }[] }[]
  components[0]!.components[0]!.emoji.name = changedGlyph
  return message
}

function streamTransport(input: PassThrough, output: PassThrough): Transport {
  const reader = new ReadBuffer()
  const transport: Transport = {
    async start() {
      output.on("data", chunk => {
        reader.append(chunk)
        for (;;) {
          const message = reader.readMessage()
          if (message === null) return
          transport.onmessage?.(message)
        }
      })
    },
    async send(message) { input.write(serializeMessage(message)) },
    async close() { input.end(); reader.clear(); transport.onclose?.() },
  }
  return transport
}

function structured(result: unknown): Record<string, unknown> {
  assert.ok(result && typeof result === "object" && "structuredContent" in result, JSON.stringify(result))
  return result.structuredContent as Record<string, unknown>
}

if (process.argv[2] === "verify-unicode-fixture") {
  const directory = process.argv[3]!
  const f = withLinkOrigin(directory, { clock: () => { throw Error("Verification sampled the clock") } })
  f.setMessage(JSON.parse(await readFile(join(directory, "provider-fixture.json"), "utf8")))
  assert.equal((await f.service.verify(...ids, request(directory))).status, "verified")
  assert.equal(f.mutations.length, 0)
  process.stdout.write("verified-unicode-without-upload")
} else {
  test("modern MCP keeps malformed Unicode private and publishes through signed review and independent readback", async context => {
    const f = await publicationFixture(context)
    const { directory } = f
    const config = { ...f.config, allowNativeInteractions: false, allowGateway: false, interactionMinWriteIntervalMs: 0 }
    const service = new ConnectorService({
      config, client: f.client, activityStore: f.log, operationStore: new FileOperationStore(join(directory, "ops")),
      writeCoordinator: f.options.writeCoordinator!, componentMessageOptions: { clock: f.options.clock! },
    })
    const input = new PassThrough(), output = new PassThrough()
    const server = runGuildControlServer({ config, service, stdin: input, stdout: output, stderr: { write: () => true }, requestStateKey: new Uint8Array(32).fill(73) })
    const client = new Client({ name: "unicode-button-protocol", version: "1.0.0" }, { capabilities: { elicitation: {} }, versionNegotiation: { mode: { pin: "2026-07-28" } } })
    context.after(async () => { await client.close(); await server.close() })
    await client.connect(streamTransport(input, output))

    const value = request(directory)
    const bad = await client.callTool({ name: "plan_component_message", arguments: {
      ...value, components: [{ kind: "link-row", buttons: [{ url: origin, emoji: { kind: "unicode", name: "private-invalid-name", "private-unexpected-key": "private-value" } }] }],
    } })
    assert.equal(bad.isError, true)
    assert.match(JSON.stringify(bad), /Discord component media input is invalid or unavailable/u)
    assert.doesNotMatch(JSON.stringify(bad), /private-invalid-name|private-unexpected-key|private-value/u)
    assert.equal(f.calls(), 0)

    const listed = (await client.listTools()).tools
    const call = async (name: string, args: Record<string, unknown>) => {
      const tool = listed.find(tool => tool.name === name)
      assert.ok(tool?.outputSchema)
      const ajv = new Ajv2020({ strict: false })
      const checkOutput = ajv.compile(tool.outputSchema as AnySchema)
      assert.equal(ajv.compile(tool.inputSchema)(args), true)
      const result = await client.callTool({ name, arguments: args })
      assert.equal(result.isError === true, false, JSON.stringify(result))
      const details = structured(result)
      assert.equal(checkOutput(details), true, JSON.stringify(checkOutput.errors))
      return details
    }
    const preview = await call("preview_component_layout", { layoutFormat: "media", components: value.components, attachments: value.attachments })
    assert.match(JSON.stringify(preview), /🧭/u)
    const plan = await call("plan_component_message", { ...value })
    assert.equal(plan.layoutFormat, "media")
    assert.match(JSON.stringify(plan), /🧭/u)

    const execute = (approval?: string, args = value) => client.request({
      method: "tools/call",
      params: { name: "execute_component_message", arguments: { ...args }, ...(approval === undefined ? {} : {
        requestState: approval, inputResponses: { confirm_component_message: { action: "accept", content: { approve: true } } },
      }) },
    }, withInputRequired(specTypeSchemas.CallToolResult), { allowInputRequired: true })
    const first = await execute()
    assert.equal(first.resultType, "input_required", JSON.stringify(first))
    assert.ok("requestState" in first && typeof first.requestState === "string")
    assert.match(JSON.stringify(first), /🧭/u)
    const substituted = {
      ...value, components: [{ ...submittedLink, buttons: [{ ...submittedLink.buttons[0], emoji: { kind: "unicode", name: changedGlyph } }] }, ...value.components.slice(1)],
    } as const
    assert.equal(structured(await execute(first.requestState, substituted)).status, "confirmation-invalid")
    assert.equal(f.mutations.length, 0)
    const completed = structured(await execute(first.requestState))
    assert.equal(completed.status, "completed", JSON.stringify(completed))
    assert.equal(completed.responseMatched, true)
    assert.equal(completed.readbackMatched, true)
    const checkExecution = new Ajv2020({ strict: false }).compile(listed.find(tool => tool.name === "execute_component_message")!.outputSchema as AnySchema)
    assert.equal(checkExecution(completed), true, JSON.stringify(checkExecution.errors))
    assert.deepEqual(f.mutations, [{ method: "POST", multipart: true, files: ["private-upload-bytes"] }])
    const provider = f.message()!
    assert.deepEqual((provider.components as { components: object[] }[])[0]!.components[0], {
      id: 2, type: 2, style: 5, disabled: true, url: origin + "/help", emoji: { name: originalGlyph },
    })
    await writeFile(join(directory, "provider-fixture.json"), JSON.stringify(provider), { mode: 0o600 })
    await rm(join(directory, "input-private.txt"))
    const auditPath = f.config.auditFile
    const audit = await readFile(auditPath, "utf8")
    assert.doesNotMatch(audit, /🧭|\/help|private-upload-bytes/u)
    assert.equal((await call("verify_component_message", { ...value })).status, "verified")
    const child = await promisify(execFile)(process.execPath, ["--import", "tsx", fileURLToPath(import.meta.url), "verify-unicode-fixture", directory], {
      env: { PATH: process.env.PATH, NODE_ENV: "test" },
    })
    assert.equal(child.stdout, "verified-unicode-without-upload")
    assert.equal(await readFile(auditPath, "utf8"), audit)
    assert.equal(f.mutations.length, 1)
  })

  for (const observation of ["response", "readback"] as const) {
    test(`a substituted glyph in the ${observation} cannot complete publication`, async context => {
      const f = await publicationFixture(context)
      const value = request(f.directory)
      const plan = await f.service.plan(...ids, value)
      let getObservations = 0
      f.response(observation === "response" ? replaceGlyph : message => message)
      f.readback(message => {
        getObservations++
        return observation === "readback" ? replaceGlyph(message) : message
      })
      await assert.rejects(f.service.execute(...ids, value, plan.digest), WriteCoordinationQuarantinedError)
      assert.equal(f.mutations.length, 1)
      assert.equal(getObservations, observation === "readback" ? 1 : 0)
      const receipt = await f.store.get("component-message", operationKeyHash(value.operationKey))
      assert.ok(receipt?.schemaVersion === 3)
      assert.equal(receipt.status, "uncertain")
      assert.equal(receipt.sourceProofDigest, null)
      assert.equal(receipt.effectProofDigest, null)
    })
  }

  test("a managed request icon remains bound to completed source and its gcm1 ID", async context => {
    const f = fixture(await componentMediaFixtureDirectory(context))
    const value: ComponentMediaMessageRequest = {
      layoutFormat: "media", action: "create", channelId, operationKey: "managed-unicode-source",
      components: [
        { kind: "request-row", buttons: [{ label: "Review", style: "primary", emoji: { kind: "unicode", name: originalGlyph } }] },
        { kind: "section", components: [{ kind: "text", content: "More information" }], accessory: { kind: "request-button", label: "Details", disabled: true, emoji: { kind: "unicode", name: "🔎" } } },
      ],
    }
    const plan = await f.service.plan(...ids, value)
    const result = await f.service.execute(...ids, value, plan.digest)
    assert.equal(result.status, "completed")
    const receipt = await f.store.get("component-message", result.operationKeyHash)
    assert.ok(receipt?.schemaVersion === 3 && receipt.status === "completed" && receipt.routeHash)
    const source = await f.store.getComponentMediaButtonSource(receipt.routeHash)
    assert.deepEqual(source?.receipt, receipt)
    const message = f.message()!
    const buttons = message.components as [
      { components: { custom_id: string; emoji: { name: string }; label: string; disabled: boolean }[] },
      { accessory: { custom_id: string; emoji: { name: string }; label: string; disabled: boolean } },
    ]
    assert.match(buttons[0].components[0]!.custom_id, /^gcm1\./u)
    assert.deepEqual(buttons[0].components[0]!.emoji, { name: originalGlyph })
    assert.deepEqual(buttons[1].accessory.emoji, { name: "🔎" })
    assert.equal(buttons[1].accessory.label, "Details")
    assert.equal(buttons[1].accessory.disabled, true)
    const valid = (observed: Record<string, unknown>) => verifyComponentMediaSource(
      f.options.mediaVerificationKey!, f.options.requestButtonKey!, { applicationId, botId, guildId, channelId }, messageId,
      snapshotComponentMediaResponse(observed.components, observed.attachments, channelId), receipt,
    )
    assert.equal(valid(message), true)
    assert.equal(valid(replaceGlyph(structuredClone(message))), false)
  })

  test("archived label-only layout and managed gcm1 signature stay byte-compatible", () => {
    const input = { components: [
      { kind: "link-row", buttons: [{ label: "Learn", url: "https://approved.example/help" }] },
      { kind: "request-row", buttons: [{ label: "Review", style: "primary" }] },
    ] }
    const intent = normalizeComponentMediaIntent(input)
    const scope = { applicationId: "500", botId: "600", guildId: "700", channelId: "100" }
    const signed = signComponentMediaButtons(requestButtonVerificationKey("synthetic-unicode-baseline"), scope, "sha256:" + "a".repeat(64), intent, [])
    const goldenId = "gcm1.W7dbcpWecsXg04bQPWAFlg.0.XlgbDkRsxEZFBJkJE87_UA"
    assert.equal(intent.symbolicBytes, 195)
    assert.deepEqual(signed.customIds, [goldenId])
    assert.equal(signed.routeHash, "sha256:b23878450eeeacf46f06130875debcbfbdcb8e141ceede68e9c00afc13260473")
    assert.equal(JSON.stringify(compileComponentMediaLayout(signed.layout, signed.customIds)),
      '[{"type":1,"components":[{"type":2,"style":5,"label":"Learn","disabled":false,"url":"https://approved.example/help"}]},{"type":1,"components":[{"type":2,"style":1,"label":"Review","disabled":false,"custom_id":"' + goldenId + '"}]}]')
  })
}
