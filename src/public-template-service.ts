import { createHmac, randomBytes } from "node:crypto"
import { lstat, realpath } from "node:fs/promises"
import { dirname, isAbsolute, parse, resolve } from "node:path"
import { types as utilTypes } from "node:util"
import { z } from "zod"

import { readOwnedLocalFileSnapshot } from "./local-file.js"
import { captureNativeRequestOptions } from "./native-request-options.js"
import { projectPublicGuildTemplate, type PublicGuildTemplateAnalysis } from "./public-template-analysis.js"
import { assertPublicTemplateCode, PublicTemplateError, sanitizePublicTemplateError, type PublicGuildTemplateClient } from "./public-template-client.js"
import type { RequestOptions } from "./types.js"

export const PUBLIC_TEMPLATE_SOURCE_LIMITS = Object.freeze({ files: 8, fileBytes: 256, pathCharacters: 4096, forbiddenTexts: 16 })
const SOURCE_LIMITATIONS = Object.freeze(["process-local-references", "file-changes-invalidate-references", "caller-retention-outside-connector-control"] as const)
const ASCII_MAX_BYTE = 0x7f

export const publicTemplateSourceRefSchema = z.string().regex(/^ptemplate_hmac_sha256_[a-f0-9]{64}$/u)
export const publicTemplateSourceInventorySchema = z.strictObject({
  schemaVersion: z.literal(1), kind: z.literal("public-template-source-inventory"),
  sources: z.array(z.strictObject({ sourceRef: publicTemplateSourceRefSchema })).min(1).max(PUBLIC_TEMPLATE_SOURCE_LIMITS.files),
  sourceCount: z.number().int().min(1).max(PUBLIC_TEMPLATE_SOURCE_LIMITS.files),
  limitations: z.tuple([z.literal(SOURCE_LIMITATIONS[0]), z.literal(SOURCE_LIMITATIONS[1]), z.literal(SOURCE_LIMITATIONS[2])]),
  privacy: z.literal("private-code-files-opaque-process-references"),
  persistence: z.literal("none"),
}).refine(value => value.sourceCount === value.sources.length, "Public template source count is invalid")
export type PublicTemplateSourceInventory = z.infer<typeof publicTemplateSourceInventorySchema>
interface SourceBinding { file: string; digest: string }

function hmac(key: Uint8Array, domain: string, value: unknown): string {
  return createHmac("sha256", key).update(domain).update("\0").update(JSON.stringify(value)).digest("hex")
}

async function checkParents(file: string): Promise<void> {
  if (typeof process.getuid !== "function") throw new PublicTemplateError("source-unavailable")
  for (let path = dirname(file); ; path = dirname(path)) {
    const metadata = await lstat(path, { bigint: true })
    if (!metadata.isDirectory() || metadata.isSymbolicLink() || (metadata.uid !== 0n && metadata.uid !== BigInt(process.getuid()))
      || (metadata.mode & 0o022n) !== 0n || await realpath(path) !== path) throw new PublicTemplateError("source-unavailable")
    if (path === parse(path).root) break
  }
}

function captureFiles(value: readonly string[]): readonly string[] {
  if (!Array.isArray(value) || utilTypes.isProxy(value) || Object.getPrototypeOf(value) !== Array.prototype
    || value.length > PUBLIC_TEMPLATE_SOURCE_LIMITS.files
    || Reflect.ownKeys(value).length !== value.length + 1) throw new PublicTemplateError("invalid-input")
  const files: string[] = []
  for (let index = 0; index < value.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
    const file: unknown = descriptor && "value" in descriptor ? descriptor.value : undefined
    if (typeof file !== "string" || file.length > PUBLIC_TEMPLATE_SOURCE_LIMITS.pathCharacters || !isAbsolute(file) || file !== resolve(file) || /[\u0000-\u001F\u007F]/u.test(file) || file.trim() !== file || files.includes(file)) throw new PublicTemplateError("invalid-input")
    files.push(file)
  }
  return Object.freeze(files)
}

export class PublicTemplateService {
  readonly #key = randomBytes(32)
  readonly #assertReadable: () => void
  readonly #files: readonly string[]
  readonly #read: PublicGuildTemplateClient["getTemplate"]
  readonly #forbidden: readonly string[]
  #sources = new Map<string, SourceBinding>()

  constructor(options: {
    assertReadable: () => void
    codeFiles: readonly string[]
    client: Pick<PublicGuildTemplateClient, "getTemplate">
    forbiddenTexts?: readonly string[]
  }) {
    if (!options || utilTypes.isProxy(options) || ![Object.prototype, null].includes(Object.getPrototypeOf(options))) throw new PublicTemplateError("invalid-input")
    const fields = Object.getOwnPropertyDescriptors(options)
    for (const descriptor of Object.values(fields)) if (!("value" in descriptor)) throw new PublicTemplateError("invalid-input")
    const assert = fields.assertReadable?.value as unknown
    if (typeof assert !== "function") throw new PublicTemplateError("invalid-input")
    this.#assertReadable = assert as () => void
    this.#files = captureFiles(fields.codeFiles?.value as readonly string[])
    const client = fields.client?.value as PublicGuildTemplateClient
    let owner: object | null = client
    let method: PropertyDescriptor | undefined
    while (owner && !method) { if (utilTypes.isProxy(owner)) throw new PublicTemplateError("invalid-input"); method = Object.getOwnPropertyDescriptor(owner, "getTemplate"); owner = Object.getPrototypeOf(owner) }
    if (!method || !("value" in method) || typeof method.value !== "function") throw new PublicTemplateError("invalid-input")
    this.#read = Reflect.apply(Function.prototype.bind, method.value, [client]) as PublicGuildTemplateClient["getTemplate"]
    const forbidden: unknown = fields.forbiddenTexts?.value ?? []
    if (!Array.isArray(forbidden) || utilTypes.isProxy(forbidden) || Object.getPrototypeOf(forbidden) !== Array.prototype
      || forbidden.length > PUBLIC_TEMPLATE_SOURCE_LIMITS.forbiddenTexts || Reflect.ownKeys(forbidden).length !== forbidden.length + 1) throw new PublicTemplateError("invalid-input")
    const copied: string[] = []
    for (let index = 0; index < forbidden.length; index++) {
      const descriptor = Object.getOwnPropertyDescriptor(forbidden, String(index))
      if (!descriptor || !("value" in descriptor) || typeof descriptor.value !== "string") throw new PublicTemplateError("invalid-input")
      copied.push(descriptor.value)
    }
    this.#forbidden = Object.freeze(copied)
  }

  async #resolve(file: string): Promise<{ code: string; digest: string }> {
    this.#assertReadable()
    let result: { code: string; digest: string }
    try {
      if (!this.#files.includes(file)) throw new PublicTemplateError("source-unavailable")
      await checkParents(file)
      const snapshot = await readOwnedLocalFileSnapshot({
        description: "Public template source", digestDomain: "public-template.source.v1", filePath: file,
        maxBytes: PUBLIC_TEMPLATE_SOURCE_LIMITS.fileBytes, planKey: this.#key, roots: [dirname(file)],
      })
      if ((BigInt(snapshot.binding.mode) & 0o7777n) !== 0o600n) throw new PublicTemplateError("source-unavailable")
      await checkParents(file)
      for (const byte of snapshot.bytes) if (byte > ASCII_MAX_BYTE) throw new PublicTemplateError("source-unavailable")
      const text = new TextDecoder("utf-8", { fatal: true }).decode(snapshot.bytes)
      const code = text.endsWith("\n") ? text.slice(0, -1) : text
      assertPublicTemplateCode(code)
      if (this.#forbidden.some(secret => secret.length > 0 && code.includes(secret))) throw new PublicTemplateError("source-unavailable")
      result = { code, digest: hmac(this.#key, "public-template.binding.v1", { file, binding: snapshot.binding, contentDigest: snapshot.contentDigest }) }
    } catch { throw new PublicTemplateError("source-unavailable") }
    this.#assertReadable()
    return result
  }

  async listSources(options: RequestOptions = {}): Promise<PublicTemplateSourceInventory> {
    this.#assertReadable()
    let captured: Readonly<RequestOptions>
    try { captured = captureNativeRequestOptions(options) } catch { throw new PublicTemplateError("invalid-input") }
    if (this.#files.length === 0) throw new PublicTemplateError("source-unavailable")
    const sources = new Map<string, SourceBinding>()
    for (const file of this.#files) {
      const { digest } = await this.#resolve(file)
      if (captured.signal?.aborted) throw new PublicTemplateError("read-failed")
      const sourceRef = `ptemplate_hmac_sha256_${hmac(this.#key, "public-template.reference.v1", digest)}`
      sources.set(sourceRef, { file, digest })
    }
    this.#assertReadable()
    this.#sources = sources
    return { schemaVersion: 1, kind: "public-template-source-inventory", sources: [...sources.keys()].map(sourceRef => ({ sourceRef })), sourceCount: sources.size, limitations: [...SOURCE_LIMITATIONS], privacy: "private-code-files-opaque-process-references", persistence: "none" }
  }

  async inspect(sourceRef: string, options: RequestOptions = {}): Promise<PublicGuildTemplateAnalysis> {
    this.#assertReadable()
    let captured: Readonly<RequestOptions>
    try { captured = captureNativeRequestOptions(options) } catch { throw new PublicTemplateError("invalid-input") }
    if (!publicTemplateSourceRefSchema.safeParse(sourceRef).success) throw new PublicTemplateError("invalid-input")
    const binding = this.#sources.get(sourceRef)
    if (!binding) throw new PublicTemplateError("source-unavailable")
    const before = await this.#resolve(binding.file)
    if (before.digest !== binding.digest) throw new PublicTemplateError("source-changed")
    if (captured.signal?.aborted) throw new PublicTemplateError("read-failed")
    let raw: unknown
    try { raw = await this.#read(before.code, captured) } catch (error) {
      throw sanitizePublicTemplateError(error)
    }
    const after = await this.#resolve(binding.file)
    if (after.digest !== binding.digest) throw new PublicTemplateError("source-changed")
    if (captured.signal?.aborted) throw new PublicTemplateError("read-failed")
    try {
      if (!raw || typeof raw !== "object" || Object.getOwnPropertyDescriptor(raw, "code")?.value !== before.code) throw new PublicTemplateError("invalid-response")
      return projectPublicGuildTemplate(raw, { forbiddenTexts: [...this.#forbidden, before.code] })
    } catch { throw new PublicTemplateError("invalid-response") }
  }
}
