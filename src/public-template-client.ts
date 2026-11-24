import { types as utilTypes } from "node:util"

import { captureNativeRequestOptions } from "./native-request-options.js"
import type { RequestOptions } from "./types.js"

export const PUBLIC_TEMPLATE_RESPONSE_MAX_BYTES = 1_048_576
export const PUBLIC_TEMPLATE_CODE_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u
const PUBLIC_TEMPLATE_ORIGIN = "https://discord.com/api/v10/guilds/templates/"

export const PUBLIC_TEMPLATE_ERROR_CODES = Object.freeze(["invalid-input", "source-unavailable", "source-changed", "read-failed", "invalid-response", "response-limit"] as const)

export class PublicTemplateError extends Error {
  override name = "PublicTemplateError"
  readonly code: (typeof PUBLIC_TEMPLATE_ERROR_CODES)[number]
  readonly status?: number

  constructor(code: PublicTemplateError["code"], status?: number) {
    if (!PUBLIC_TEMPLATE_ERROR_CODES.includes(code) || status !== undefined && (!Number.isInteger(status) || status < 100 || status > 599)) throw new RangeError("Public template diagnostic is invalid")
    super(`Public template ${code}`)
    this.code = code
    if (status !== undefined) this.status = status
  }
}

export function sanitizePublicTemplateError(error: unknown, fallback: PublicTemplateError["code"] = "read-failed"): PublicTemplateError {
  if (error && typeof error === "object" && !utilTypes.isProxy(error) && error instanceof PublicTemplateError) {
    const code = Object.getOwnPropertyDescriptor(error, "code")?.value as PublicTemplateError["code"] | undefined
    const status = Object.getOwnPropertyDescriptor(error, "status")?.value as unknown
    if (code && PUBLIC_TEMPLATE_ERROR_CODES.includes(code) && (status === undefined || typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599)) return new PublicTemplateError(code, status)
  }
  return new PublicTemplateError(fallback)
}

export function assertPublicTemplateCode(code: unknown): asserts code is string {
  if (typeof code !== "string" || !PUBLIC_TEMPLATE_CODE_PATTERN.test(code)) throw new PublicTemplateError("invalid-input")
}

export class PublicGuildTemplateClient {
  readonly #fetch: typeof fetch

  constructor(options: { fetch?: typeof fetch } = {}) {
    if (!options || utilTypes.isProxy(options) || ![Object.prototype, null].includes(Object.getPrototypeOf(options))
      || Reflect.ownKeys(options).some(key => key !== "fetch")) throw new PublicTemplateError("invalid-input")
    const selected = Object.getOwnPropertyDescriptor(options, "fetch")
    if (selected && (!("value" in selected) || typeof selected.value !== "function")) throw new PublicTemplateError("invalid-input")
    this.#fetch = selected?.value ?? globalThis.fetch
  }

  async getTemplate(code: string, options: RequestOptions = {}): Promise<unknown> {
    assertPublicTemplateCode(code)
    let captured: Readonly<RequestOptions>
    try { captured = captureNativeRequestOptions(options) } catch { throw new PublicTemplateError("invalid-input") }
    let response: Response
    try {
      response = await this.#fetch(`${PUBLIC_TEMPLATE_ORIGIN}${encodeURIComponent(code)}`, {
        method: "GET", redirect: "error", ...(captured.signal ? { signal: captured.signal } : {}),
        headers: { Accept: "application/json" },
      })
    } catch { throw new PublicTemplateError("read-failed") }
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined)
      throw new PublicTemplateError("read-failed", response.status)
    }
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    try { reader = response.body?.getReader() } catch { throw new PublicTemplateError("invalid-response") }
    if (!reader) throw new PublicTemplateError("invalid-response")
    const chunks: Uint8Array[] = []
    let total = 0
    try {
      for (;;) {
        const next = await reader.read()
        if (next.done) break
        total += next.value.byteLength
        if (total > PUBLIC_TEMPLATE_RESPONSE_MAX_BYTES) throw new PublicTemplateError("response-limit")
        chunks.push(next.value)
      }
      if (captured.signal?.aborted) throw new PublicTemplateError("read-failed")
      const bytes = new Uint8Array(total)
      let offset = 0
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
      const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)
        || Object.getOwnPropertyDescriptor(parsed, "code")?.value !== code) throw new PublicTemplateError("invalid-response")
      return parsed
    } catch (error) {
      await reader.cancel().catch(() => undefined)
      if (error instanceof PublicTemplateError) throw error
      throw new PublicTemplateError("invalid-response")
    } finally { reader.releaseLock() }
  }
}
