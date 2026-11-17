import assert from "node:assert/strict"
import test from "node:test"

import type { ApplicationSkuRecord } from "../src/application-sku-audit-service.js"
import {
  ApplicationMonetizationAuditService,
  type ApplicationMonetizationAuditServiceClient,
} from "../src/application-monetization-audit-service.js"
import type {
  ApplicationEntitlementBeneficiary,
  ApplicationEntitlementPageOptions,
  ApplicationSubscriptionPageOptions,
} from "../src/discord-client.js"
import {
  ApplicationMonetizationEvidenceError,
  DiscordApiError,
} from "../src/errors.js"
import type {
  DiscordApplication,
  DiscordApplicationEntitlement,
  DiscordSkuSubscription,
  RequestOptions,
} from "../src/types.js"

const APPLICATION_ID = "500000000000000001"
const BOT_ID = "600000000000000001"
const USER_ID = "700000000000000001"
const GUILD_ID = "800000000000000001"
const SKU_ID = "900000000000000001"
const OTHER_SKU_ID = "900000000000000002"
const ENTITLEMENT_ID = "910000000000000001"
const SUBSCRIPTION_ID = "920000000000000001"

function application(): DiscordApplication {
  return {
    description: "Connector",
    id: APPLICATION_ID,
    name: "Connector",
  }
}

function sku(
  id = SKU_ID,
  type: ApplicationSkuRecord["type"]["name"] = "subscription",
): ApplicationSkuRecord {
  return {
    flags: {
      available: true,
      guildSubscription: false,
      purchaseScope: "user",
      unknownBitCount: 0,
      userSubscription: true,
    },
    id,
    name: "Supporter",
    nameCharacters: 9,
    slug: "supporter",
    slugCharacters: 9,
    type: {
      code: type === "subscription" ? 5 : 2,
      name: type,
    },
    unknownFieldCount: 0,
  }
}

function entitlement(
  overrides: Partial<DiscordApplicationEntitlement> & Record<string, unknown> = {},
): DiscordApplicationEntitlement {
  return {
    application_id: APPLICATION_ID,
    consumed: false,
    deleted: false,
    ends_at: "2026-09-01T00:00:00+00:00",
    id: ENTITLEMENT_ID,
    sku_id: SKU_ID,
    starts_at: "2026-08-01T00:00:00+00:00",
    type: 1,
    user_id: USER_ID,
    ...overrides,
  }
}

function subscription(
  overrides: Partial<DiscordSkuSubscription> & Record<string, unknown> = {},
): DiscordSkuSubscription {
  return {
    canceled_at: null,
    current_period_end: "2026-09-01T00:00:00+00:00",
    current_period_start: "2026-08-01T00:00:00+00:00",
    entitlement_ids: [ENTITLEMENT_ID],
    id: SUBSCRIPTION_ID,
    renewal_sku_ids: [SKU_ID],
    sku_ids: [SKU_ID],
    status: 0,
    user_id: USER_ID,
    ...overrides,
  }
}

class FixtureClient implements ApplicationMonetizationAuditServiceClient {
  entitlementGetCalls: Array<{
    applicationId: string
    entitlementId: string
    options: RequestOptions
  }> = []
  entitlementGetResponse: unknown = entitlement()
  entitlementCalls: Array<{
    applicationId: string
    beneficiary: ApplicationEntitlementBeneficiary
    options: ApplicationEntitlementPageOptions
    skuIds: readonly string[]
  }> = []
  entitlementResponse: unknown = []
  subscriptionCalls: Array<{
    options: ApplicationSubscriptionPageOptions
    skuId: string
    userId: string
  }> = []
  subscriptionResponse: unknown = []
  subscriptionGetResponse: unknown = subscription()
  subscriptionGetFailure: Error | null = null
  subscriptionGetCalls: Array<{
    options: RequestOptions
    skuId: string
    subscriptionId: string
    userId: string
  }> = []

  async getApplicationSubscription(
    skuId: string,
    subscriptionId: string,
    userId: string,
    options: RequestOptions = {},
  ): Promise<DiscordSkuSubscription> {
    this.subscriptionGetCalls.push({ options, skuId, subscriptionId, userId })
    if (this.subscriptionGetFailure) throw this.subscriptionGetFailure
    return this.subscriptionGetResponse as DiscordSkuSubscription
  }

  async getApplicationEntitlement(
    applicationId: string,
    entitlementId: string,
    options: RequestOptions = {},
  ): Promise<DiscordApplicationEntitlement> {
    this.entitlementGetCalls.push({ applicationId, entitlementId, options })
    return this.entitlementGetResponse as DiscordApplicationEntitlement
  }

  async listApplicationEntitlements(
    applicationId: string,
    beneficiary: ApplicationEntitlementBeneficiary,
    skuIds: readonly string[],
    options: ApplicationEntitlementPageOptions = {},
  ): Promise<DiscordApplicationEntitlement[]> {
    this.entitlementCalls.push({ applicationId, beneficiary, options, skuIds })
    return this.entitlementResponse as DiscordApplicationEntitlement[]
  }

  async listApplicationSubscriptions(
    skuId: string,
    userId: string,
    options: ApplicationSubscriptionPageOptions = {},
  ): Promise<DiscordSkuSubscription[]> {
    this.subscriptionCalls.push({ options, skuId, userId })
    return this.subscriptionResponse as DiscordSkuSubscription[]
  }
}

function fixture() {
  const client = new FixtureClient()
  return {
    client,
    service: new ApplicationMonetizationAuditService({ client }),
  }
}

test("application entitlement audit projects exact present-access evidence", async () => {
  const privateFutureValue = "private-future-entitlement-value"
  const { client, service } = fixture()
  client.entitlementResponse = [
    entitlement({
      future_private_field: privateFutureValue,
      type: 99,
    }),
  ]
  const signal = new AbortController().signal

  const result = await service.auditEntitlements(
    application(),
    BOT_ID,
    { type: "user", userId: USER_ID },
    [SKU_ID],
    [sku()],
    { after: "900000000000000000", limit: 2, signal },
  )

  assert.deepEqual(result.application, { botId: BOT_ID, id: APPLICATION_ID })
  assert.deepEqual(result.beneficiary, { id: USER_ID, type: "user" })
  assert.deepEqual(result.records, [{
    consumed: false,
    endsAt: "2026-09-01T00:00:00.000Z",
    id: ENTITLEMENT_ID,
    skuId: SKU_ID,
    startsAt: "2026-08-01T00:00:00.000Z",
    type: "unknown",
    unknownFieldCount: 1,
  }])
  assert.deepEqual(result.evidence, { unknownFields: 1, unknownTypes: 1 })
  assert.equal(result.inventory.projectionComplete, false)
  assert.deepEqual(result.page, {
    boundaryIds: { first: ENTITLEMENT_ID, last: ENTITLEMENT_ID },
    cursor: { after: "900000000000000000", before: null },
    possibleMore: false,
    requestedLimit: 2,
    returned: 1,
  })
  assert.deepEqual(client.entitlementCalls, [{
    applicationId: APPLICATION_ID,
    beneficiary: { type: "user", userId: USER_ID },
    options: { after: "900000000000000000", limit: 2, signal },
    skuIds: [SKU_ID],
  }])
  const serialized = JSON.stringify(result)
  assert.doesNotMatch(serialized, new RegExp(privateFutureValue, "u"))
  assert.doesNotMatch(serialized, /99/u)
})

test("user entitlement audit rejects a guild-beneficiary purchase by that user", async () => {
  const { client, service } = fixture()
  client.entitlementResponse = [entitlement({ guild_id: GUILD_ID })]

  await assert.rejects(
    service.auditEntitlements(
      application(),
      BOT_ID,
      { type: "user", userId: USER_ID },
      [SKU_ID],
      [sku()],
    ),
    ApplicationMonetizationEvidenceError,
  )
})

test("guild entitlement audit omits purchaser user identity", async () => {
  const purchaserId = "700000000000000099"
  const { client, service } = fixture()
  client.entitlementResponse = [entitlement({
    guild_id: GUILD_ID,
    user_id: purchaserId,
  })]

  const result = await service.auditEntitlements(
    application(),
    BOT_ID,
    { type: "guild", guildId: GUILD_ID },
    [SKU_ID],
    [sku()],
  )

  assert.deepEqual(result.beneficiary, { id: GUILD_ID, type: "guild" })
  assert.doesNotMatch(JSON.stringify(result), new RegExp(purchaserId, "u"))
  assert.ok(result.privacy.omitted.includes("guild-entitlement-purchaser-user-ids"))
})

test("application entitlement audit rejects inconsistent or malformed evidence", async () => {
  const cases: unknown[] = [
    entitlement({ application_id: "500000000000000002" }),
    entitlement({ sku_id: OTHER_SKU_ID }),
    entitlement({ user_id: "700000000000000002" }),
    entitlement({ deleted: true }),
    entitlement({ consumed: "false" as never }),
    entitlement({ starts_at: "2026-02-31T00:00:00Z" }),
    entitlement({
      ends_at: "2026-08-01T00:00:00Z",
      starts_at: "2026-09-01T00:00:00Z",
    }),
    entitlement({ id: "invalid" }),
    null,
  ]
  for (const value of cases) {
    const { client, service } = fixture()
    client.entitlementResponse = [value]
    await assert.rejects(
      service.auditEntitlements(
        application(),
        BOT_ID,
        { type: "user", userId: USER_ID },
        [SKU_ID],
        [sku(), sku(OTHER_SKU_ID)],
      ),
      ApplicationMonetizationEvidenceError,
    )
  }

  const duplicate = fixture()
  duplicate.client.entitlementResponse = [entitlement(), entitlement()]
  await assert.rejects(
    duplicate.service.auditEntitlements(
      application(),
      BOT_ID,
      { type: "user", userId: USER_ID },
      [SKU_ID],
      [sku()],
    ),
    ApplicationMonetizationEvidenceError,
  )

  await assert.rejects(
    fixture().service.auditEntitlements(
      application(),
      BOT_ID,
      { type: "user", userId: USER_ID },
      [OTHER_SKU_ID],
      [sku()],
    ),
    /not owned by the pinned application/u,
  )
})

test("exact application entitlement inspection projects deleted and future evidence safely", async () => {
  const privateFutureValue = "private-exact-entitlement-value"
  const { client, service } = fixture()
  client.entitlementGetResponse = entitlement({
    deleted: true,
    future_private_field: privateFutureValue,
    type: 99,
  })
  const selectedSku = sku()
  selectedSku.flags.unknownBitCount = 1
  selectedSku.unknownFieldCount = 1
  const signal = new AbortController().signal

  const result = await service.inspectEntitlement(
    application(),
    BOT_ID,
    { type: "user", userId: USER_ID },
    ENTITLEMENT_ID,
    SKU_ID,
    [selectedSku],
    { signal },
  )

  assert.deepEqual(result.application, { botId: BOT_ID, id: APPLICATION_ID })
  assert.deepEqual(result.beneficiary, { id: USER_ID, type: "user" })
  assert.deepEqual(result.entitlement, {
    consumed: false,
    deleted: true,
    endsAt: "2026-09-01T00:00:00.000Z",
    id: ENTITLEMENT_ID,
    skuId: SKU_ID,
    startsAt: "2026-08-01T00:00:00.000Z",
    type: "unknown",
    unknownFieldCount: 1,
  })
  assert.deepEqual(result.sku, {
    available: true,
    id: SKU_ID,
    purchaseScope: "user",
    type: "subscription",
  })
  assert.deepEqual(result.evidence, {
    projectionComplete: false,
    unknownFields: 1,
    unknownSkuFields: 1,
    unknownSkuFlagBits: 1,
    unknownSkuType: false,
    unknownType: true,
  })
  assert.deepEqual(client.entitlementGetCalls, [{
    applicationId: APPLICATION_ID,
    entitlementId: ENTITLEMENT_ID,
    options: { signal },
  }])
  assert.doesNotMatch(JSON.stringify(result), new RegExp(privateFutureValue, "u"))
  assert.doesNotMatch(JSON.stringify(result), /99/u)
})

test("exact application entitlement inspection rejects mismatched identity and scope evidence", async () => {
  const cases: unknown[] = [
    entitlement({ id: "910000000000000002" }),
    entitlement({ application_id: "500000000000000002" }),
    entitlement({ sku_id: OTHER_SKU_ID }),
    entitlement({ user_id: "700000000000000002" }),
    entitlement({ deleted: "false" as never }),
    null,
  ]
  for (const value of cases) {
    const { client, service } = fixture()
    client.entitlementGetResponse = value
    await assert.rejects(
      service.inspectEntitlement(
        application(),
        BOT_ID,
        { type: "user", userId: USER_ID },
        ENTITLEMENT_ID,
        SKU_ID,
        [sku()],
      ),
      ApplicationMonetizationEvidenceError,
    )
  }

  const { service } = fixture()
  await assert.rejects(
    service.inspectEntitlement(
      application(),
      BOT_ID,
      { type: "user", userId: USER_ID },
      ENTITLEMENT_ID,
      OTHER_SKU_ID,
      [sku()],
    ),
    /not owned by the pinned application/u,
  )
})

test("application subscription audit minimizes exact-user lifecycle evidence", async () => {
  const privateFutureValue = "private-future-subscription-value"
  const unconfiguredSkuId = OTHER_SKU_ID
  const { client, service } = fixture()
  client.subscriptionResponse = [subscription({
    canceled_at: "2026-08-20T12:30:00-05:00",
    country: "US",
    future_private_field: privateFutureValue,
    renewal_sku_ids: [unconfiguredSkuId],
    sku_ids: [SKU_ID, unconfiguredSkuId],
    status: 2,
  })]

  const result = await service.auditSubscriptions(
    application(),
    BOT_ID,
    USER_ID,
    SKU_ID,
    [SKU_ID],
    [sku(), sku(unconfiguredSkuId)],
    { before: "930000000000000001", limit: 3 },
  )

  assert.deepEqual(result.records, [{
    canceledAt: "2026-08-20T17:30:00.000Z",
    currentPeriod: {
      end: "2026-09-01T00:00:00.000Z",
      start: "2026-08-01T00:00:00.000Z",
    },
    entitlementCount: 1,
    id: SUBSCRIPTION_ID,
    relatedSkus: {
      configuredIds: [SKU_ID],
      omittedUnconfigured: 1,
    },
    renewalSkus: {
      configuredIds: [],
      omittedUnconfigured: 1,
    },
    status: "ending",
    unknownFieldCount: 1,
  }])
  assert.deepEqual(result.inventory, {
    accessAuthority: "entitlements-only",
    completeness: "bounded-user-and-sku-page",
    projectionComplete: false,
    skuId: SKU_ID,
    userId: USER_ID,
  })
  assert.deepEqual(result.evidence, { unknownFields: 1, unknownStatuses: 0 })
  assert.deepEqual(client.subscriptionCalls, [{
    options: { before: "930000000000000001", limit: 3 },
    skuId: SKU_ID,
    userId: USER_ID,
  }])
  const serialized = JSON.stringify(result)
  assert.doesNotMatch(serialized, /US/u)
  assert.doesNotMatch(serialized, new RegExp(ENTITLEMENT_ID, "u"))
  assert.doesNotMatch(serialized, new RegExp(unconfiguredSkuId, "u"))
  assert.doesNotMatch(serialized, new RegExp(privateFutureValue, "u"))
})

test("application subscription audit counts future status without returning its value", async () => {
  const { client, service } = fixture()
  client.subscriptionResponse = [subscription({ status: 99 })]

  const result = await service.auditSubscriptions(
    application(),
    BOT_ID,
    USER_ID,
    SKU_ID,
    [SKU_ID],
    [sku()],
  )

  assert.equal(result.records[0]?.status, "unknown")
  assert.equal(result.evidence.unknownStatuses, 1)
  assert.doesNotMatch(JSON.stringify(result), /99/u)
})

test("application subscription audit rejects unsafe scope and evidence", async () => {
  await assert.rejects(
    fixture().service.auditSubscriptions(
      application(),
      BOT_ID,
      USER_ID,
      SKU_ID,
      [SKU_ID],
      [sku(SKU_ID, "durable")],
    ),
    /requires a current application subscription SKU/u,
  )
  await assert.rejects(
    fixture().service.auditSubscriptions(
      application(),
      BOT_ID,
      USER_ID,
      SKU_ID,
      [OTHER_SKU_ID],
      [sku(), sku(OTHER_SKU_ID)],
    ),
    /outside the configured scope/u,
  )

  const cases: unknown[] = [
    subscription({ user_id: "700000000000000002" }),
    subscription({ sku_ids: [OTHER_SKU_ID] }),
    subscription({ sku_ids: [SKU_ID, "900000000000000099"] }),
    subscription({ current_period_start: "2026-02-31T00:00:00Z" }),
    subscription({
      current_period_end: "2026-08-01T00:00:00Z",
      current_period_start: "2026-09-01T00:00:00Z",
    }),
    subscription({ entitlement_ids: ["invalid"] }),
    subscription({ renewal_sku_ids: ["invalid"] }),
    subscription({ country: "USA" }),
    subscription({ status: -1 }),
    null,
  ]
  for (const value of cases) {
    const { client, service } = fixture()
    client.subscriptionResponse = [value]
    await assert.rejects(
      service.auditSubscriptions(
        application(),
        BOT_ID,
        USER_ID,
        SKU_ID,
        [SKU_ID, OTHER_SKU_ID],
        [sku(), sku(OTHER_SKU_ID)],
      ),
      ApplicationMonetizationEvidenceError,
    )
  }

  const duplicate = fixture()
  duplicate.client.subscriptionResponse = [subscription(), subscription()]
  await assert.rejects(
    duplicate.service.auditSubscriptions(
      application(),
      BOT_ID,
      USER_ID,
      SKU_ID,
      [SKU_ID],
      [sku()],
    ),
    ApplicationMonetizationEvidenceError,
  )
})

function inspectSubscription(
  target: ReturnType<typeof fixture>,
  options: RequestOptions = {},
) {
  return target.service.inspectSubscription(
    application(),
    BOT_ID,
    USER_ID,
    SUBSCRIPTION_ID,
    SKU_ID,
    [SKU_ID],
    [sku(), sku(OTHER_SKU_ID)],
    options,
  )
}

function auditHistory(
  target: ReturnType<typeof fixture>,
  options: ApplicationEntitlementPageOptions = {},
) {
  return target.service.auditEntitlements(
    application(),
    BOT_ID,
    { type: "user", userId: USER_ID },
    [SKU_ID],
    [sku()],
    options,
  )
}

test("exact subscription inspection minimizes owned lifecycle evidence and binds the selected user and ID", async () => {
  const target = fixture()
  target.client.subscriptionGetResponse = subscription({
    country: "US",
    future_secret: "private-subscription-value",
    sku_ids: [SKU_ID, OTHER_SKU_ID],
    renewal_sku_ids: [OTHER_SKU_ID],
    status: 99,
  })
  const signal = new AbortController().signal
  const result = await inspectSubscription(target, { signal })
  assert.deepEqual(result.subject, {
    accessAuthority: "entitlements-only",
    skuId: SKU_ID,
    userId: USER_ID,
  })
  assert.deepEqual(result.application, { botId: BOT_ID, id: APPLICATION_ID })
  assert.equal(result.subscription.id, SUBSCRIPTION_ID)
  assert.equal(result.subscription.status, "unknown")
  assert.deepEqual(result.subscription.relatedSkus, { configuredIds: [SKU_ID], omittedUnconfigured: 1 })
  assert.deepEqual(result.subscription.renewalSkus, { configuredIds: [], omittedUnconfigured: 1 })
  assert.equal(result.evidence.unknownStatus, true)
  assert.equal(result.evidence.unknownFields, 1)
  assert.equal(result.evidence.projectionComplete, false)
  assert.deepEqual(target.client.subscriptionGetCalls, [{
    skuId: SKU_ID,
    subscriptionId: SUBSCRIPTION_ID,
    userId: USER_ID,
    options: { signal },
  }])
  assert.equal(target.client.subscriptionCalls.length, 0)
  assert.equal(result.privacy.persistence, "none")
  assert.doesNotMatch(JSON.stringify(result), new RegExp(`${OTHER_SKU_ID}|${ENTITLEMENT_ID}|private-subscription-value|US|99`, "u"))
})

test("exact subscription inspection rejects mismatched and malformed nested evidence", async () => {
  const cases: unknown[] = [
    null,
    subscription({ id: "920000000000000002" }),
    subscription({ user_id: "700000000000000002" }),
    subscription({ sku_ids: [OTHER_SKU_ID] }),
    subscription({ sku_ids: [SKU_ID, "900000000000000099"] }),
    subscription({ sku_ids: [SKU_ID, SKU_ID] }),
    subscription({ renewal_sku_ids: ["900000000000000099"] }),
    subscription({ renewal_sku_ids: [OTHER_SKU_ID, OTHER_SKU_ID] }),
    subscription({ entitlement_ids: [ENTITLEMENT_ID, ENTITLEMENT_ID] }),
    subscription({ entitlement_ids: new Array(1) }),
    subscription({ current_period_start: "2026-02-31T00:00:00Z" }),
    subscription({ current_period_end: "2026-07-01T00:00:00Z" }),
    subscription({ canceled_at: "private-invalid-timestamp" }),
    subscription({ status: -1 }),
    subscription({ status: 0.5 }),
  ]
  for (const value of cases) {
    const target = fixture()
    target.client.subscriptionGetResponse = value
    await assert.rejects(() => inspectSubscription(target), ApplicationMonetizationEvidenceError)
    assert.equal(target.client.subscriptionGetCalls.length, 1)
  }
})

test("exact subscription inspection fails before transport for invalid scope and SKU type", async () => {
  for (const invalid of ["application", "bot", "user", "subscription", "scope", "type"] as const) {
    const target = fixture()
    await assert.rejects(() => target.service.inspectSubscription(
      invalid === "application" ? { ...application(), id: "0" } : application(),
      invalid === "bot" ? "0" : BOT_ID,
      invalid === "user" ? "0" : USER_ID,
      invalid === "subscription" ? "0" : SUBSCRIPTION_ID,
      SKU_ID,
      invalid === "scope" ? [OTHER_SKU_ID] : [SKU_ID],
      [sku(SKU_ID, invalid === "type" ? "durable" : "subscription"), sku(OTHER_SKU_ID)],
    ))
    assert.equal(target.client.subscriptionGetCalls.length, 0)
  }
})

test("exact subscription inspection includes SKU unknown evidence in projection coverage", async () => {
  const target = fixture()
  const selected = sku()
  selected.unknownFieldCount = 1
  selected.flags.unknownBitCount = 1
  const result = await target.service.inspectSubscription(
    application(), BOT_ID, USER_ID, SUBSCRIPTION_ID, SKU_ID, [SKU_ID], [selected],
  )
  assert.deepEqual(result.evidence, {
    projectionComplete: false,
    unknownFields: 0,
    unknownStatus: false,
    unknownSkuFields: 1,
    unknownSkuFlagBits: 1,
    unknownSkuType: false,
  })
})

test("exact subscription inspection preserves API errors and cancellation", async () => {
  const apiFailures = [403, 404].map((status) => new DiscordApiError({
    message: "Discord request failed",
    method: "GET",
    route: "/skus/{sku.id}/subscriptions/{subscription.id}",
    status,
  }))
  for (const failure of [...apiFailures, new DOMException("Canceled", "AbortError")]) {
    const target = fixture()
    target.client.subscriptionGetFailure = failure
    await assert.rejects(() => inspectSubscription(target), (error: unknown) => error === failure)
    assert.equal(target.client.subscriptionGetCalls.length, 1)
  }
})

test("entitlement history independently selects ended and deleted rows without changing the present view", async () => {
  for (const includeEnded of [false, true]) {
    for (const includeDeleted of [false, true]) {
      const target = fixture()
      target.client.entitlementResponse = [entitlement({ deleted: includeDeleted })]
      const result = await auditHistory(target, { includeEnded, includeDeleted })
      const historical = includeEnded || includeDeleted
      assert.equal(result.inventory.completeness, historical ? "bounded-historical-beneficiary-page" : "bounded-present-access-page")
      if (historical) {
        assert.deepEqual(result.inventory.history, { includeEnded, includeDeleted })
        assert.equal(result.records[0]?.deleted, includeDeleted)
        assert.match(result.warnings.join(" "), /historical/u)
        assert.doesNotMatch(result.warnings.join(" "), /filters ended and deleted entitlements out/u)
      } else {
        assert.equal(Object.hasOwn(result.inventory, "history"), false)
        assert.equal(Object.hasOwn(result.records[0]!, "deleted"), false)
      }
      assert.deepEqual(target.client.entitlementCalls[0]?.options, { includeEnded, includeDeleted })
    }
  }
  const defaults = fixture()
  const explicit = fixture()
  defaults.client.entitlementResponse = [entitlement()]
  explicit.client.entitlementResponse = [entitlement()]
  assert.deepEqual(await auditHistory(defaults), await auditHistory(explicit, { includeEnded: false, includeDeleted: false }))
})

test("historical entitlement evidence retains scope checks and only permits deleted rows when selected", async () => {
  for (const value of [
    entitlement({ deleted: true }),
    entitlement({ application_id: "500000000000000002" }),
    entitlement({ sku_id: OTHER_SKU_ID }),
    entitlement({ user_id: "700000000000000002" }),
  ]) {
    const target = fixture()
    target.client.entitlementResponse = [value]
    await assert.rejects(() => auditHistory(target, { includeEnded: true }), ApplicationMonetizationEvidenceError)
  }
  const target = fixture()
  target.client.entitlementResponse = [entitlement({
    guild_id: GUILD_ID,
    user_id: "700000000000000099",
    deleted: true,
    type: 10,
    parent_id: "private-future-value",
  })]
  const result = await target.service.auditEntitlements(
    application(), BOT_ID, { type: "guild", guildId: GUILD_ID }, [SKU_ID], [sku()],
    { includeDeleted: true },
  )
  assert.equal(result.evidence.unknownTypes, 1)
  assert.equal(result.evidence.unknownFields, 1)
  assert.equal(result.inventory.projectionComplete, false)
  assert.doesNotMatch(JSON.stringify(result), /700000000000000099|private-future-value/u)
})

test("historical entitlement audit rejects invalid runtime selectors and malformed bounded pages", async () => {
  for (const value of [null, 0, "true"]) {
    const target = fixture()
    await assert.rejects(() => auditHistory(target, { includeEnded: value as never }), RangeError)
    await assert.rejects(() => auditHistory(target, { includeDeleted: value as never }), RangeError)
    assert.equal(target.client.entitlementCalls.length, 0)
  }
  for (const value of [
    null,
    {},
    new Array(1),
    [entitlement(), entitlement()],
    [entitlement(), entitlement({ id: "910000000000000002" })],
  ]) {
    const target = fixture()
    target.client.entitlementResponse = value
    await assert.rejects(() => auditHistory(target, { includeEnded: true, limit: 1 }), ApplicationMonetizationEvidenceError)
  }
  const duplicate = fixture()
  duplicate.client.entitlementResponse = [entitlement(), entitlement()]
  await assert.rejects(
    () => auditHistory(duplicate, { includeDeleted: true, limit: 2 }),
    ApplicationMonetizationEvidenceError,
  )
})

test("exact subscription inspection remains optional for existing programmatic audit clients", async () => {
  const client = {
    getApplicationEntitlement: async () => entitlement(),
    listApplicationEntitlements: async () => [],
    listApplicationSubscriptions: async () => [],
  }
  const service = new ApplicationMonetizationAuditService({ client })
  assert.equal((await service.auditSubscriptions(application(), BOT_ID, USER_ID, SKU_ID, [SKU_ID], [sku()])).records.length, 0)
  await assert.rejects(() => service.inspectSubscription(application(), BOT_ID, USER_ID, SUBSCRIPTION_ID, SKU_ID, [SKU_ID], [sku()]), (error: unknown) => error instanceof ApplicationMonetizationEvidenceError && error.message === "Discord application subscription inspection is unavailable")
})

test("exact subscription inspection rejects pre-canceled reads before transport", async () => {
  const target = fixture()
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(() => inspectSubscription(target, { signal: controller.signal }), { name: "AbortError" })
  assert.equal(target.client.subscriptionGetCalls.length, 0)
})

test("exact and listed subscriptions accept null country without returning geography", async () => {
  const target = fixture()
  target.client.subscriptionGetResponse = subscription({ country: null })
  target.client.subscriptionResponse = [subscription({ country: null })]
  const exact = await inspectSubscription(target)
  const listed = await target.service.auditSubscriptions(
    application(), BOT_ID, USER_ID, SKU_ID, [SKU_ID], [sku()],
  )
  assert.equal(exact.subscription.id, SUBSCRIPTION_ID)
  assert.deepEqual(listed.records, [exact.subscription])
  assert.equal(Object.hasOwn(exact.subscription, "country"), false)
  assert.equal(Object.hasOwn(listed.records[0]!, "country"), false)
  assert.equal(exact.evidence.unknownFields, 0)
  assert.equal(listed.evidence.unknownFields, 0)
})

test("exact and listed subscriptions reject invalid non-null country evidence", async () => {
  for (const country of ["us", "USA", "", 12, false, {}]) {
    const target = fixture()
    const value = subscription({ country: country as never })
    target.client.subscriptionGetResponse = value
    target.client.subscriptionResponse = [value]
    await assert.rejects(() => inspectSubscription(target), ApplicationMonetizationEvidenceError)
    await assert.rejects(
      () => target.service.auditSubscriptions(
        application(), BOT_ID, USER_ID, SKU_ID, [SKU_ID], [sku()],
      ),
      ApplicationMonetizationEvidenceError,
    )
  }
})

test("exact and listed subscriptions require explicit renewal and cancellation observations", async () => {
  for (const field of ["renewal_sku_ids", "canceled_at"] as const) {
    for (const missing of ["absent", "undefined"] as const) {
      const target = fixture()
      const value: Record<string, unknown> = { ...subscription() }
      if (missing === "absent") delete value[field]
      else value[field] = undefined
      target.client.subscriptionGetResponse = value
      await assert.rejects(() => inspectSubscription(target), ApplicationMonetizationEvidenceError)
      target.client.subscriptionResponse = [value]
      await assert.rejects(
        () => target.service.auditSubscriptions(
          application(), BOT_ID, USER_ID, SKU_ID, [SKU_ID], [sku()],
        ),
        ApplicationMonetizationEvidenceError,
      )
    }
  }
})

test("exact and listed subscriptions accept explicitly null renewal and cancellation", async () => {
  const target = fixture()
  target.client.subscriptionGetResponse = subscription({
    canceled_at: null,
    renewal_sku_ids: null,
  })
  target.client.subscriptionResponse = [target.client.subscriptionGetResponse]
  const result = await inspectSubscription(target)
  const listed = await target.service.auditSubscriptions(
    application(), BOT_ID, USER_ID, SKU_ID, [SKU_ID], [sku()],
  )
  assert.equal(result.subscription.canceledAt, null)
  assert.deepEqual(result.subscription.renewalSkus, {
    configuredIds: null,
    omittedUnconfigured: 0,
  })
  assert.equal(result.evidence.projectionComplete, true)
  assert.deepEqual(listed.records, [result.subscription])
  assert.equal(listed.inventory.projectionComplete, true)
})
