import { createHash } from "node:crypto"
import { CONNECTOR_LIMITS, DISCORD_LIMITS, IDEMPOTENCY_KEY_PATTERN } from "./constants.js"

export function encodeDiscordAuditReason(auditReason: string): string {
  if (!auditReason.trim()) {
    throw new RangeError("Discord audit reason must not be blank")
  }
  let encoded: string
  try {
    encoded = encodeURIComponent(auditReason)
  } catch (error) {
    throw new RangeError("Discord audit reason contains invalid Unicode", { cause: error })
  }
  if (encoded.length > DISCORD_LIMITS.auditReasonEncodedCharacters) {
    throw new RangeError(
      `Discord audit reason must not exceed ${DISCORD_LIMITS.auditReasonEncodedCharacters} URL-encoded characters`,
    )
  }
  return encoded
}

export function operationKeyHash(operationKey: string): string {
  if (
    typeof operationKey !== "string"
    || operationKey.length < CONNECTOR_LIMITS.idempotencyKeyMinimumCharacters
    || operationKey.length > CONNECTOR_LIMITS.idempotencyKeyCharacters
    || !IDEMPOTENCY_KEY_PATTERN.test(operationKey)
  ) {
    throw new RangeError(
      `Discord operation key must be ${CONNECTOR_LIMITS.idempotencyKeyMinimumCharacters}-${CONNECTOR_LIMITS.idempotencyKeyCharacters} safe ASCII characters`,
    )
  }
  return `sha256:${createHash("sha256")
    .update("guildcontrol-operation-key.v1\0")
    .update(operationKey)
    .digest("hex")}`
}
