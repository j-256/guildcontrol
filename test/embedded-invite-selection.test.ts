import assert from "node:assert/strict"
import test from "node:test"
import { classifyInviteCreationSelection, hasStreamInviteTarget } from "../src/stream-invite.js"

const TARGET = { kind: "embedded-application", applicationId: "300", acknowledgeApplicationLaunch: true }

test("embedded invite selection is explicit and distinct from stream event and ordinary requests", () => {
  assert.equal(classifyInviteCreationSelection({ specialTarget: TARGET }), "embedded-application")
  assert.equal(hasStreamInviteTarget({ specialTarget: TARGET }), false)
  assert.equal(classifyInviteCreationSelection({}), "ordinary")
  assert.equal(classifyInviteCreationSelection({ specialTarget: { kind: "stream", userId: "400", acknowledgeStreamExposure: true } }), "stream")
  assert.equal(classifyInviteCreationSelection({ eventAssociation: { scheduledEventId: "500", acknowledgeEventExposure: true } }), "event")
})

test("embedded selector classification refuses malformed own data before callbacks or fallback", () => {
  let callbacks = 0
  const hostile = Object.defineProperty({}, "kind", { enumerable: true, get() { callbacks++; return "embedded-application" } })
  for (const value of [
    { specialTarget: undefined }, { specialTarget: null }, { specialTarget: false },
    { specialTarget: { ...TARGET, userId: "400" } },
    { specialTarget: { ...TARGET, acknowledgeApplicationLaunch: undefined } },
    { specialTarget: { ...TARGET, applicationId: "0300" } },
    { specialTarget: TARGET, eventAssociation: undefined },
    { specialTarget: TARGET, eventAssociation: { scheduledEventId: "500", acknowledgeEventExposure: true } },
    Object.create({ specialTarget: TARGET }),
    { specialTarget: Object.assign(Object.create({ applicationId: "300" }), { kind: "embedded-application", acknowledgeApplicationLaunch: true }) },
    { specialTarget: hostile },
    { specialTarget: new Proxy(TARGET, { get() { callbacks++; return "embedded-application" } }) },
    new Proxy({ specialTarget: TARGET }, { ownKeys() { callbacks++; return [] } }),
  ]) assert.throws(() => classifyInviteCreationSelection(value))
  assert.equal(callbacks, 0)
})

test("embedded selection never reads an inherited target discriminant", () => {
  const original = Object.getOwnPropertyDescriptor(Object.prototype, "kind")
  let callbacks = 0
  try {
    Object.defineProperty(Object.prototype, "kind", { configurable: true, get() { callbacks++; return "embedded-application" } })
    assert.throws(() => classifyInviteCreationSelection({ specialTarget: { applicationId: "300", acknowledgeApplicationLaunch: true } }))
  } finally {
    if (original) Object.defineProperty(Object.prototype, "kind", original)
    else Reflect.deleteProperty(Object.prototype, "kind")
  }
  assert.equal(callbacks, 0)
})
