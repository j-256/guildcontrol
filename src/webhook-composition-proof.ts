import { createHmac, timingSafeEqual } from "node:crypto"
import { captureMessageAttachmentEditValue } from "./message-attachment-edit-evidence.js"
import { reviewedPlanDigest, REVIEWED_PLAN_DIGEST_PATTERN } from "./reviewed-plan.js"

type Projection = "plan" | "result" | "failure"

export function webhookCompositionRequestProof(key: Uint8Array, input: unknown): string {
  return reviewedPlanDigest(key, { domain: "guildcontrol-webhook-composition-display-request.v1", input })
}

export function webhookCompositionProofKey(token: string): Uint8Array {
  return createHmac("sha256", token).update("guildcontrol-webhook-composition-projection-key.v1").digest()
}

export function sealWebhookCompositionProjection<T extends object>(key: Uint8Array, kind: Projection, value: T) {
  const captured = captureMessageAttachmentEditValue(value)
  return { ...captured, proof: reviewedPlanDigest(key, { domain: "guildcontrol-webhook-composition-projection.v1", kind, captured }) }
}

export function openWebhookCompositionProjection<T extends object>(
  key: Uint8Array, kind: Projection, value: T,
): Omit<T, "proof"> {
  const captured = captureMessageAttachmentEditValue(value) as T & { proof?: unknown }
  const { proof, ...projection } = captured
  if (typeof proof !== "string" || !REVIEWED_PLAN_DIGEST_PATTERN.test(proof)) throw new RangeError("Webhook composition review proof is unavailable")
  const expected = sealWebhookCompositionProjection(key, kind, projection).proof
  if (!timingSafeEqual(Buffer.from(proof), Buffer.from(expected))) throw new RangeError("Webhook composition review proof does not match")
  return projection
}
