import { ConfigurationError } from "./errors.js"

export const HOST_LAUNCHER_VERSION_MAX_CHARACTERS = 256
const VERSION_PATTERN = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/u
const NUMERIC_IDENTIFIER = /^[0-9]+$/u
interface Version { core: readonly bigint[]; prerelease: readonly string[] }
function parse(value: unknown): Version {
  if (typeof value !== "string" || value.length > HOST_LAUNCHER_VERSION_MAX_CHARACTERS || value.trim() !== value) throw new ConfigurationError("Host launcher version must be a bounded exact SemVer")
  const match = VERSION_PATTERN.exec(value)
  if (!match) throw new ConfigurationError("Host launcher version must be a bounded exact SemVer")
  const prerelease = match[4]?.split(".") ?? []
  if (prerelease.some(part => NUMERIC_IDENTIFIER.test(part) && part.length > 1 && part.startsWith("0"))) throw new ConfigurationError("Host launcher version must be a bounded exact SemVer")
  return { core: [BigInt(match[1]!), BigInt(match[2]!), BigInt(match[3]!)], prerelease }
}
export function normalizeHostLauncherVersion(value: unknown): string {
  parse(value)
  return value as string
}
export function compareHostLauncherVersions(left: string, right: string): -1 | 0 | 1 {
  const a = parse(left), b = parse(right)
  for (let index = 0; index < a.core.length; index++) {
    if (a.core[index]! < b.core[index]!) return -1
    if (a.core[index]! > b.core[index]!) return 1
  }
  if (a.prerelease.length === 0 || b.prerelease.length === 0) return a.prerelease.length === b.prerelease.length ? 0 : a.prerelease.length === 0 ? 1 : -1
  for (let index = 0; index < Math.max(a.prerelease.length, b.prerelease.length); index++) {
    const x = a.prerelease[index], y = b.prerelease[index]
    if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? -1 : 1
    if (x === y) continue
    const numericX = NUMERIC_IDENTIFIER.test(x), numericY = NUMERIC_IDENTIFIER.test(y)
    if (numericX && numericY) return BigInt(x) < BigInt(y) ? -1 : 1
    if (numericX !== numericY) return numericX ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}
