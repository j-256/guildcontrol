import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { readFile, readdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import test from "node:test"
import { compileComponentLayout, normalizeComponentLayout } from "../src/component-layout.js"
import { ScopePolicy } from "../src/policy.js"
import { JsonlActivityLog } from "../src/activity-log.js"
import type { ComponentMediaMessageRequest } from "../src/component-media-request.js"
import { ComponentMessageService, type ComponentMessageServiceOptions } from "../src/component-message-service.js"
import { operationKeyHash, type ComponentMediaMessageOperationReceipt, type OperationStore } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import type { WriteCoordinator } from "../src/write-coordination.js"
import { createComponentMediaServiceFixture as fake, componentMediaFixtureDirectory as folder, componentMediaFileRequest as publication, componentMediaTextRequest as textRequest, componentMediaFixtureIds } from "./component-media-fixture.js"

const { applicationId: APP, botId: BOT, channelId: CHANNEL, messageId: MESSAGE, attachmentId: FILE, ownerId: OWNER, permissions } = componentMediaFixtureIds
const ids = [APP, BOT, "unknown"] as const
type Data = Record<string, unknown>
const completedEdit = (): ComponentMediaMessageRequest => ({ ...textRequest(), action: "edit", operationKey: "edit-terminal-effect", messageId: MESSAGE,
  components: [{ kind: "text", content: "Edited" }], attachments: [], acknowledgeRemovedAttachmentIds: [] })
const PAST_MEMBER_TIMEOUT = "2025-12-01T00:00:00.000Z"
const childMode = process.argv[2] === "verify-media-fixture"
if (childMode) {
  const dir = process.argv[3]!
  let clockCalls = 0
  const f = fake(dir, { clock: () => { clockCalls++; throw Error("Verification sampled the clock") } })
  f.setMemberTimeout(PAST_MEMBER_TIMEOUT)
  f.setMessage(JSON.parse(await readFile(join(dir, "provider-fixture.json"), "utf8")) as Data)
  const verified = await f.service.verify(...ids, process.argv[4] === "edit" ? completedEdit() : publication(dir))
  assert.equal(clockCalls, 0)
  assert.equal(verified.status, "verified")
  assert.equal(f.mutations.length, 0)
  process.stdout.write("verified-without-upload")
} else {
  test("native multipart publication survives a process restart with the owned upload removed", async context => {
    const dir = await folder(context), f = fake(dir), request = publication(dir)
    const plan = await f.service.plan(...ids, request)
    assert.equal(plan.target.finalAttachments[0]?.filename, "private.txt")
    const result = await f.service.execute(...ids, request, plan.digest)
    assert.equal(result.status, "completed")
    assert.deepEqual(f.mutations, [{ method: "POST", multipart: true, files: ["private-upload-bytes"] }])
    const receipt = await f.store.get("component-message", result.operationKeyHash)
    assert.ok(receipt?.schemaVersion === 3 && receipt.sourceProofDigest)
    assert.doesNotMatch(JSON.stringify(result) + JSON.stringify(receipt) + await readFile(join(dir, "audit.jsonl"), "utf8"), /private\.txt|private-upload|Private alt|Private attachment|reviewed\.jpg|input-private/)
    await writeFile(join(dir, "provider-fixture.json"), JSON.stringify(f.message()), { mode: 0o600 })
    await rm(join(dir, "input-private.txt"))
    const child = await promisify(execFile)(process.execPath, ["--import", "tsx", fileURLToPath(import.meta.url), "verify-media-fixture", dir], { env: { PATH: process.env.PATH, NODE_ENV: "test" } })
    assert.equal(child.stdout, "verified-without-upload")
    await assert.rejects(f.service.plan(...ids, request))
    await assert.rejects(f.service.plan(...ids, { action: "create", operationKey: request.operationKey, channelId: CHANNEL, components: [{ kind: "text", content: "Legacy" }] }))
  })

  test("retain, remove, explicitly preserve undisplayed files and skip a true static no-op", async context => {
    const dir = await folder(context), f = fake(dir), create = publication(dir)
    await f.service.execute(...ids, create, (await f.service.plan(...ids, create)).digest)
    await rm(join(dir, "input-private.txt"))
    const retained = { ...textRequest(), action: "edit", messageId: MESSAGE, operationKey: "edit-retain-private", attachments: [{ kind: "retain", ref: "Manual", attachmentId: FILE }], acknowledgeRemovedAttachmentIds: [] } as const
    const plan = await f.service.plan(...ids, retained)
    assert.deepEqual(plan.target.undisplayedRetainedRefs, ["Manual"])
    await f.service.execute(...ids, retained, plan.digest)
    assert.equal(f.mutations.at(-1)?.multipart, false)
    const noop = { ...retained, operationKey: "edit-noop-private" }
    const np = await f.service.plan(...ids, noop)
    assert.equal(np.writeRequired, false)
    assert.equal((await f.service.execute(...ids, noop, np.digest)).activityId, null)
    assert.equal((await f.service.verify(...ids, noop)).reason, "operation-not-found")
    const removal = { ...retained, attachments: [], operationKey: "edit-remove-private" }
    await assert.rejects(f.service.plan(...ids, removal))
    const removed = { ...removal, acknowledgeRemovedAttachmentIds: [FILE] }
    await f.service.execute(...ids, removed, (await f.service.plan(...ids, removed)).digest)
    assert.deepEqual(f.message()?.attachments, [])
    assert.equal(f.mutations.length, 3)
  })

  test("malformed callbacks, pin drift, origin denial and missing permissions prevent publication", async context => {
    const dir = await folder(context), f = fake(dir), request = publication(dir)
    let callbacks = 0
    await assert.rejects(async () => f.service.plan(...ids, Object.defineProperty({ ...request }, "layoutFormat", { get() { callbacks++; return "media" } })))
    await assert.rejects(async () => f.service.plan(...ids, request, Object.defineProperty({}, "signal", { get() { callbacks++; return undefined } })))
    assert.equal(callbacks, 0); assert.equal(f.calls(), 0)
    f.setBot(OWNER)
    await assert.rejects(f.service.plan(...ids, request)); f.setBot(BOT)
    f.setFlags(0)
    await assert.rejects(f.service.plan(...ids, request)); f.setFlags(262144)
    for (const perm of [DISCORD_PERMISSIONS.EMBED_LINKS, DISCORD_PERMISSIONS.ATTACH_FILES, DISCORD_PERMISSIONS.READ_MESSAGE_HISTORY, DISCORD_PERMISSIONS.SEND_MESSAGES]) {
      f.setBits(permissions & ~perm)
      await assert.rejects(f.service.plan(...ids, request))
    }
    f.setBits(permissions)
    ;(f.config.componentMediaOrigins as Set<string>).clear()
    await assert.rejects(f.service.plan(...ids, request))
    assert.equal(f.mutations.length, 0)
  })

  for (const [label, change, expected] of [
    ["HTTP 403", (f: ReturnType<typeof fake>) => f.setStatus(403), "failed"],
    ["HTTP 503", (f: ReturnType<typeof fake>) => f.setStatus(503), "uncertain"],
    ["response substituted author", (f: ReturnType<typeof fake>) => f.response(value => ({ ...value, author: { id: OWNER, bot: true } })), "uncertain"],
    ["GET substituted effect", (f: ReturnType<typeof fake>) => f.readback(value => ({ ...value, components: [{ type: 10, id: 1, content: "different" }] })), "uncertain"],
  ] as const) test(label + " records the one-shot outcome and omits a terminal source proof", async context => {
    const dir = await folder(context), f = fake(dir), request = textRequest(), plan = await f.service.plan(...ids, request)
    change(f)
    await assert.rejects(f.service.execute(...ids, request, plan.digest), error => { assert.doesNotMatch(String(error), /private-provider/); return true })
    assert.equal(f.mutations.length, 1)
    const receipt = await f.store.get("component-message", operationKeyHash(request.operationKey))
    assert.ok(receipt?.schemaVersion === 3)
    assert.equal(receipt.status, expected); assert.equal(receipt.sourceProofDigest, null)
    const unproven = await f.service.verify(...ids, request)
    assert.equal(unproven.receiptStatus, null); assert.equal(unproven.timestamp, null); assert.equal(unproven.activityId, null)
    assert.equal(unproven.reason, "operation-" + expected)
    await assert.rejects(f.service.plan(...ids, request))
  })

  test("replacing upload bytes after pending audit fails before native dispatch", async context => {
    const dir = await folder(context), log = new JsonlActivityLog(join(dir, "audit.jsonl"))
    const f = fake(dir, { activityStore: { list: log.list.bind(log), append: async entry => {
      await log.append(entry)
      if (entry.status === "pending") await writeFile(join(dir, "input-private.txt"), "changed-upload-bytes")
    } } })
    const request = publication(dir), plan = await f.service.plan(...ids, request)
    await assert.rejects(f.service.execute(...ids, request, plan.digest))
    assert.equal(f.mutations.length, 0)
    assert.equal((await f.store.get("component-message", plan.operationKeyHash))?.status, "failed")
  })

  test("managed publication proves both the insert-only pointer and completed source on every button edit", async context => {
    const dir = await folder(context), f = fake(dir)
    const request = { ...textRequest(), components: [{ kind: "request-row", buttons: [{ label: "Review" }] }] } as ComponentMediaMessageRequest
    const plan = await f.service.plan(...ids, request)
    await f.service.execute(...ids, request, plan.digest)
    const edit = { ...request, action: "edit", operationKey: "new-button-binding", messageId: MESSAGE, attachments: [], acknowledgeRemovedAttachmentIds: [] } as const
    assert.equal((await f.service.plan(...ids, edit)).writeRequired, true)
    assert.equal((await f.service.verify(...ids, request)).status, "verified")
    const pointer = (await readdir(join(dir, "ops"))).find(item => item.startsWith("component-media-route-v1-"))
    assert.ok(pointer)
    await rm(join(dir, "ops", pointer), { recursive: true })
    const unproven = await f.service.verify(...ids, request)
    assert.equal(unproven.status, "drifted"); assert.equal(unproven.guildId, null)
    await assert.rejects(f.service.plan(...ids, edit))
  })
  test("read-only verification returns only neutral metadata for every unproven state", async context => {
    const dir = await folder(context), f = fake(dir), request = textRequest()
    const plan = await f.service.plan(...ids, request)
    await f.service.execute(...ids, request, plan.digest)
    const receipt = await f.store.get("component-message", plan.operationKeyHash)
    assert.ok(receipt?.schemaVersion === 3)
    const original = structuredClone(f.message()!)
    let candidate: unknown = receipt
    let writes = 0
    const readOnly = new ComponentMessageService({ ...f.options, operationStore: {
      get: async () => candidate, reserve: () => { writes++; throw Error() }, finish: () => { writes++; throw Error() },
    } as OperationStore, attachmentRoots: [], attachmentMaxBytes: 0 })
    function neutral(value: Awaited<ReturnType<typeof readOnly.verify>>, status: string, reason: string) {
      assert.equal(value.status, status); assert.equal(value.reason, reason)
      for (const key of ["activityId", "guildId", "messageId", "timestamp", "receiptStatus", "planDigest", "url"] as const) assert.equal(value[key], null, key)
      assert.equal(value.readbackMatched, false); assert.equal(value.requestMatched, false)
    }
    candidate = undefined
    neutral(await readOnly.verify(...ids, request), "not-found", "operation-not-found")
    candidate = { ...receipt, privateField: "untrusted-storage" }
    neutral(await readOnly.verify(...ids, request), "blocked", "receipt-target-mismatch")
    candidate = { ...receipt, guildId: OWNER }
    neutral(await readOnly.verify(...ids, request), "blocked", "receipt-target-mismatch")
    candidate = { ...receipt, applicationId: OWNER }
    neutral(await readOnly.verify(...ids, request), "blocked", "receipt-target-mismatch")
    candidate = receipt
    neutral(await readOnly.verify(...ids, { ...request, components: [{ kind: "text", content: "Other" }] }), "blocked", "request-mismatch")
    candidate = { ...receipt, sourceProofDigest: "hmac-sha256:" + "f".repeat(64) }
    neutral(await readOnly.verify(...ids, request), "drifted", "message-state-mismatch")
    const { effectProofDigest, ...missingEffect } = receipt
    assert.ok(effectProofDigest && effectProofDigest !== receipt.sourceProofDigest)
    candidate = missingEffect
    neutral(await readOnly.verify(...ids, request), "blocked", "receipt-target-mismatch")
    candidate = { ...receipt, effectProofDigest: receipt.sourceProofDigest }
    neutral(await readOnly.verify(...ids, request), "drifted", "message-state-mismatch")
    candidate = { ...receipt, status: "pending", effectProofDigest: null, sourceProofDigest: null, verification: null, resourceId: null }
    neutral(await readOnly.verify(...ids, request), "blocked", "operation-pending")
    candidate = receipt
    f.setMessage(null)
    neutral(await readOnly.verify(...ids, request), "drifted", "message-missing")
    f.setMessage(original)
    f.setBits(permissions & ~DISCORD_PERMISSIONS.READ_MESSAGE_HISTORY)
    neutral(await readOnly.verify(...ids, request), "drifted", "message-state-mismatch")
    f.setBits(DISCORD_PERMISSIONS.READ_MESSAGE_HISTORY | DISCORD_PERMISSIONS.VIEW_CHANNEL)
    assert.equal((await readOnly.verify(...ids, request)).status, "verified")
    assert.equal(writes, 0); assert.equal(f.mutations.length, 1)
  })

  test("an owned pending receipt changed by audit is preserved without dispatch or terminal overwrite", async context => {
    const dir = await folder(context), original = fake(dir)
    let pending: ComponentMediaMessageOperationReceipt | undefined
    let finishes = 0
    const service = new ComponentMessageService({ ...original.options,
      writeCoordinator: { run: async (_intent, run) => run() },
      operationStore: {
        get: async () => pending,
        reserve: async value => { assert.ok(value.kind === "component-message" && value.schemaVersion === 3); pending = value; return { created: true, receipt: value } },
        finish: async () => { finishes++ },
      },
      activityStore: { list: original.log.list.bind(original.log), append: async () => { pending = { ...pending!, activityId: "foreign-activity" } } },
    })
    const request = textRequest(), plan = await service.plan(...ids, request)
    await assert.rejects(service.execute(...ids, request, plan.digest))
    assert.equal(pending!.activityId, "foreign-activity"); assert.equal(finishes, 0); assert.equal(original.mutations.length, 0)
  })

  test("a claim covers both edit targets, and an indeterminate operation quarantines overlapping writes", async context => {
    const dir = await folder(context), f = fake(dir)
    const targets: unknown[] = []
    const coordinator = f.options.writeCoordinator!
    const recording: WriteCoordinator = { run: (intent, run) => { targets.push(intent.targets); return coordinator.run(intent, run) } }
    const service = new ComponentMessageService({ ...f.options, writeCoordinator: recording })
    const request = textRequest(), plan = await service.plan(...ids, request)
    await service.execute(...ids, request, plan.digest)
    f.setStatus(503)
    const edit = { ...textRequest("media-quarantined-edit"), action: "edit", messageId: MESSAGE, components: [{ kind: "text", content: "Edit" }], attachments: [], acknowledgeRemovedAttachmentIds: [] } as const
    const editPlan = await service.plan(...ids, edit)
    await assert.rejects(service.execute(...ids, edit, editPlan.digest), { name: "WriteCoordinationQuarantinedError" })
    assert.deepEqual(targets, [[{ kind: "channel", id: CHANNEL }], [{ kind: "channel", id: CHANNEL }, { kind: "message", id: MESSAGE }]])
    const other = textRequest("other-chosen-operation")
    await assert.rejects(service.execute(...ids, other, (await service.plan(...ids, other)).digest))
    assert.equal(f.mutations.length, 2)
  })

  test("terminal activity failure leaves the canonical verified proof, while terminal receipt failure leaves a pending operation", async context => {
    for (const failReceipt of [false, true]) {
      const dir = await folder(context), f = fake(dir), request = textRequest()
      const options = { ...f.options, writeCoordinator: { run: async (_intent, run) => run() } } satisfies ComponentMessageServiceOptions
      if (failReceipt) options.operationStore = { get: f.store.get.bind(f.store), reserve: f.store.reserve.bind(f.store), finish: async () => { throw Error("private-store-error") } }
      else options.activityStore = { list: f.log.list.bind(f.log), append: async entry => {
        if (entry.status === "completed") throw Error("private-audit-error")
        await f.log.append(entry)
      } }
      const service = new ComponentMessageService(options)
      const plan = await service.plan(...ids, request)
      await assert.rejects(service.execute(...ids, request, plan.digest), error => {
        assert.ok(error && typeof error === "object" && "result" in error)
        assert.equal((error.result as Data).status, failReceipt ? "completed-operation-record-failed" : "completed-audit-failed")
        assert.doesNotMatch(JSON.stringify(error), /private-(?:store|audit)-error/)
        return true
      })
      const verify = await service.verify(...ids, request)
      assert.equal(verify.status, failReceipt ? "blocked" : "verified")
      assert.equal(f.mutations.length, 1)
    }
  })

  test("pending callbacks cannot revoke scoped origins at dispatch or change identity or readiness before the final build", async context => {
    for (const change of ["identity", "origin", "readiness"] as const) {
      const dir = await folder(context), f = fake(dir)
      let pointerChecks = 0, readinessChecks = 0, ready = true
      const store = f.store
      const service = new ComponentMessageService({ ...f.options,
        requestButtonReadiness: async guildId => {
          const evidence = { ...await f.options.requestButtonReadiness!(guildId), ready }
          if (++readinessChecks === 4) {
            if (change === "identity") f.setBot(OWNER)
            if (change === "readiness") ready = false
          }
          return evidence
        },
        operationStore: {
          get: store.get.bind(store), reserve: store.reserve.bind(store), finish: store.finish.bind(store), getComponentMediaButtonSource: store.getComponentMediaButtonSource.bind(store),
          async ensureComponentMediaButtonRoute(pending) {
            await store.ensureComponentMediaButtonRoute(pending)
            if (++pointerChecks === 2 && change === "origin") (f.config.componentMediaOrigins as Set<string>).clear()
          },
        },
      })
      const base = publication(dir)
      const request = { ...base, components: [...base.components, { kind: "request-row", buttons: [{ label: "Review" }] }] } as ComponentMediaMessageRequest
      const plan = await service.plan(...ids, request)
      await assert.rejects(service.execute(...ids, request, plan.digest))
      assert.equal((await f.store.get("component-message", plan.operationKeyHash))?.status, "failed")
      assert.equal(f.mutations.length, 0)
    }
  })
  test("media inventory evidence must be independently complete on the mutation and fresh GET", async context => {
    for (const boundary of ["response", "readback"] as const) for (const change of ["missing-occurrence", "new-identity", "wrong-size", "wrong-description"] as const) {
      if (boundary === "response" && change === "new-identity") continue
      const dir = await folder(context), f = fake(dir), request = publication(dir), plan = await f.service.plan(...ids, request)
      f[boundary](raw => {
        const files = raw.attachments as Data[], components = raw.components as Data[]
        const file = files[0]!, media = components[0]!.file as Data
        if (change === "missing-occurrence") delete media.attachment_id
        if (change === "wrong-size") file.size = 1
        if (change === "wrong-description") delete file.description
        if (change === "new-identity") {
          file.id = OWNER; file.url = "https://cdn.discordapp.com/attachments/" + CHANNEL + "/" + OWNER + "/private.txt"
          media.attachment_id = OWNER
        }
        return raw
      })
      await assert.rejects(f.service.execute(...ids, request, plan.digest))
      const receipt = await f.store.get("component-message", plan.operationKeyHash)
      assert.ok(receipt?.schemaVersion === 3); assert.equal(receipt.status, "uncertain"); assert.equal(receipt.sourceProofDigest, null)
      assert.equal(f.mutations.length, 1)
    }
  })

  test("silent, interaction, reply, legacy-content and foreign-message edit before-states are ineligible", async context => {
    const dir = await folder(context), f = fake(dir), request = textRequest()
    await f.service.execute(...ids, request, (await f.service.plan(...ids, request)).digest)
    const original = structuredClone(f.message()!), edit = { ...textRequest("media-before-eligibility"), action: "edit", messageId: MESSAGE, attachments: [], acknowledgeRemovedAttachmentIds: [] } as const
    for (const change of [{ flags: 32768 | 4096 }, { flags: 0 }, { interaction_metadata: {} }, { webhook_id: OWNER }, { type: 19 }, { content: "legacy" }, { author: { id: OWNER, bot: true } }]) {
      f.setMessage({ ...original, ...change }); await assert.rejects(f.service.plan(...ids, edit))
    }
    f.setMessage({ ...original, flags: 32768 | 4, pinned: true })
    assert.equal((await f.service.plan(...ids, edit)).current?.flags, 32768 | 4)
    assert.equal(f.mutations.length, 1)
  })

  test("pending audit failure and late abort preserve content-free failure without Discord writes", async context => {
    for (const shouldAbort of [false, true]) {
      const dir = await folder(context), f = fake(dir), controller = new AbortController()
      const service = new ComponentMessageService({ ...f.options,
        activityStore: { list: f.log.list.bind(f.log), append: async entry => {
          if (entry.status === "pending") {
            if (!shouldAbort) throw Error("private-audit-context")
            controller.abort("private-abort-reason")
          }
          await f.log.append(entry)
        } },
      })
      const request = textRequest(), plan = await service.plan(...ids, request)
      await assert.rejects(service.execute(...ids, request, plan.digest, { signal: controller.signal }), error => {
        assert.ok(error && typeof error === "object" && "result" in error)
        assert.equal((error.result as Data).status, shouldAbort ? "failed" : "blocked-audit-failed")
        assert.doesNotMatch(JSON.stringify(error), /private-(?:abort|audit)-/); return true
      })
      assert.equal(f.mutations.length, 0); assert.equal((await f.store.get("component-message", plan.operationKeyHash))?.status, "failed")
    }
  })

  test("caller-owned changes after the first async boundary cannot replace the reviewed body", async context => {
    const dir = await folder(context), f = fake(dir), request = textRequest()
    const mutable = structuredClone(request) as unknown as { components: { content: string }[] }
    const plan = await f.service.plan(...ids, mutable as unknown as ComponentMediaMessageRequest)
    const executing = f.service.execute(...ids, mutable as unknown as ComponentMediaMessageRequest, plan.digest)
    mutable.components[0]!.content = "unreviewed-after-dispatch-entry"
    await executing
    assert.equal((f.message()?.components as Data[])[0]?.content, "Private reviewed text")
  })
  test("a legacy signed button can transition through explicit media review only without unbound files", async context => {
    const dir = await folder(context), f = fake(dir), request = publication(dir)
    await f.service.execute(...ids, request, (await f.service.plan(...ids, request)).digest)
    const legacyLayout = normalizeComponentLayout([{ kind: "text", content: "Signed request" }, { kind: "request-row", buttons: [{ label: "Request" }] }])
    const legacy = compileComponentLayout(legacyLayout, {
      key: f.options.requestButtonKey!, binding: { applicationId: APP, botId: BOT, guildId: componentMediaFixtureIds.guildId,
        channelId: CHANNEL, operationKeyHash: operationKeyHash("legacy-signed-source") },
    })
    const edit = { ...textRequest("legacy-media-transition"), action: "edit", messageId: MESSAGE, attachments: [], acknowledgeRemovedAttachmentIds: [] } as const
    const source = { ...f.message(), components: legacy.map((node, index) => node.type === 1 ? { ...node, id: index + 1, components: node.components.map(button => ({ ...button, id: 3 })) } : { ...node, id: index + 1 }) }
    f.setMessage(source)
    await assert.rejects(f.service.plan(...ids, edit))
    f.setMessage({ ...source, attachments: [] })
    const plan = await f.service.plan(...ids, edit)
    assert.equal(plan.writeRequired, true)
    assert.equal((await f.service.execute(...ids, edit, plan.digest)).status, "completed")
  })

  test("private-thread creation requires independent parent-mediated channel and attachment scopes plus exact membership", async context => {
    const dir = await folder(context), f = fake(dir), request = publication(dir), parentId = "200000000000000002", guildId = componentMediaFixtureIds.guildId
    let member = true
    f.setBits(permissions | DISCORD_PERMISSIONS.SEND_MESSAGES_IN_THREADS)
    Object.defineProperty(f.client, "getChannel", { value: async (id: string) => id === parentId
      ? { id, guild_id: guildId, type: 0, permission_overwrites: [] }
      : { id, guild_id: guildId, parent_id: parentId, type: 12, thread_metadata: { archived: false, locked: false, auto_archive_duration: 60, archive_timestamp: "2026-01-02T03:04:05Z" } } })
    Object.defineProperty(f.client, "getThreadMember", { value: async () => ({ id: CHANNEL, user_id: member ? BOT : OWNER, flags: 0, join_timestamp: "2026-01-02T03:04:05Z" }) })
    const base = { ...f.config, threadReadMode: "inherit" as const, allowedChannelIds: new Set([parentId]), interactionChannelIds: new Set([parentId]), attachmentChannelIds: new Set([parentId]) }
    const service = new ComponentMessageService({ ...f.options, policy: new ScopePolicy({ ...base, threadMessageWriteMode: "inherit" }) })
    assert.equal((await service.plan(...ids, request)).permission.privateThreadAccess, "lookup-succeeded")
    await assert.rejects(new ComponentMessageService({ ...f.options, policy: new ScopePolicy({ ...base, threadMessageWriteMode: "exact" }) }).plan(...ids, request))
    await assert.rejects(new ComponentMessageService({ ...f.options, policy: new ScopePolicy({ ...base, threadMessageWriteMode: "inherit", attachmentChannelIds: new Set([OWNER]) }) }).plan(...ids, request))
    member = false
    await assert.rejects(service.plan(...ids, request))
    assert.equal(f.mutations.length, 0)
  })
}

if (!childMode) {
  for (const drift of ["substituted", "missing"] as const) test("the final media readiness read checks a " + drift + " route before dispatch", async context => {
    const dir = await folder(context), f = fake(dir)
    let checks = 0
    const service = new ComponentMessageService({ ...f.options, requestButtonReadiness: async guildId => {
      if (++checks === 5) {
        const route = (await readdir(join(dir, "ops"))).find(name => name.startsWith("component-media-route-v1-"))!
        const path = join(dir, "ops", route)
        if (drift === "missing") await rm(path, { recursive: true })
        else {
          const file = join(path, "pointer.json")
          const pointer = JSON.parse(await readFile(file, "utf8")) as Data
          await writeFile(file, JSON.stringify({ ...pointer, operationKeyHash: operationKeyHash("another-route-owner") }) + "\n")
        }
      }
      return f.options.requestButtonReadiness!(guildId)
    } })
    const request = { ...textRequest(), components: [{ kind: "request-row", buttons: [{ label: "Review" }] }] } as ComponentMediaMessageRequest
    const plan = await service.plan(...ids, request)
    if (drift === "substituted") {
      await assert.rejects(service.execute(...ids, request, plan.digest))
      assert.equal(f.mutations.length, 0)
      assert.equal((await f.store.get("component-message", plan.operationKeyHash))?.status, "failed")
    } else {
      assert.equal((await service.execute(...ids, request, plan.digest)).status, "completed")
      assert.equal(f.mutations.length, 1)
      assert.equal((await service.verify(...ids, request)).status, "verified")
    }
    assert.equal(checks, 5)
  })

  for (const action of ["create", "edit"] as const) test("read-only media verification binds the completed " + action + " envelope", async context => {
    const dir = await folder(context), f = fake(dir), create = textRequest()
    await f.service.execute(...ids, create, (await f.service.plan(...ids, create)).digest)
    const request = action === "create" ? create : completedEdit()
    if (action === "edit") await f.service.execute(...ids, request, (await f.service.plan(...ids, request)).digest)
    let clockCalls = 0
    const verify = new ComponentMessageService({ ...f.options, clock: () => { clockCalls++; throw Error("Verification sampled the clock") } })
    f.setMemberTimeout(PAST_MEMBER_TIMEOUT)
    const original = f.message()!
    if (action === "edit") {
      await writeFile(join(dir, "provider-fixture.json"), JSON.stringify(original), { mode: 0o600 })
      const child = await promisify(execFile)(process.execPath, ["--import", "tsx", fileURLToPath(import.meta.url), "verify-media-fixture", dir, "edit"], { env: { PATH: process.env.PATH, NODE_ENV: "test" } })
      assert.equal(child.stdout, "verified-without-upload")
    }
    assert.equal((await verify.verify(...ids, request)).status, "verified")
    assert.equal(clockCalls, 0)
    for (const changed of [{ timestamp: "2026-01-03T03:04:05.000Z" }, { pinned: true }, { flags: 32772 }]) {
      f.setMessage({ ...original, ...changed })
      assert.equal((await verify.verify(...ids, request)).status, "drifted", JSON.stringify(changed))
    }
  })

  test("verification enforces read authority and timeout evidence without sampling the publication clock", async context => {
    const f = fake(await folder(context)), request = textRequest()
    await f.service.execute(...ids, request, (await f.service.plan(...ids, request)).digest)
    const verify = new ComponentMessageService({ ...f.options, clock: () => { throw Error("Verification sampled the clock") } })
    f.setMemberTimeout("2099-01-01T00:00:00.000Z")
    await assert.rejects(f.service.plan(...ids, textRequest("new-write-during-timeout")))
    f.setBits(DISCORD_PERMISSIONS.READ_MESSAGE_HISTORY | DISCORD_PERMISSIONS.VIEW_CHANNEL)
    assert.equal((await verify.verify(...ids, request)).status, "verified")
    f.setBits(DISCORD_PERMISSIONS.VIEW_CHANNEL)
    assert.equal((await verify.verify(...ids, request)).status, "drifted")
    f.setBits(permissions)
    f.setMemberTimeout("2026-02-30T00:00:00.000Z")
    assert.equal((await verify.verify(...ids, request)).status, "drifted")
    assert.equal(f.mutations.length, 1)
  })

  test("selected uploads admit a full code-point description and reject excess before reservation", async context => {
    const dir = await folder(context), f = fake(dir), create = publication(dir)
    for (const count of [1025, 1024]) {
      const request = { ...create, operationKey: "description-bound-" + count,
        attachments: [{ kind: "upload", ref: "Manual", filename: "private.txt", filePath: join(dir, "input-private.txt"), description: "😀".repeat(count) }] } as const
      if (count === 1025) {
        await assert.rejects(async () => f.service.plan(...ids, request))
        assert.equal(await f.store.get("component-message", operationKeyHash(request.operationKey)), undefined)
        assert.equal(f.mutations.length, 0)
      } else {
        const plan = await f.service.plan(...ids, request)
        assert.equal((await f.service.execute(...ids, request, plan.digest)).status, "completed")
        assert.equal((await f.store.get("component-message", plan.operationKeyHash))?.status, "completed")
        assert.equal(f.mutations.length, 1)
      }
    }
  })
}
