export const EXACT_ISO_TIMESTAMP_LIMITS = Object.freeze({ minimumCharacters: 20, maximumCharacters: 35 })
const NATIVE_DATE = Date
const NATIVE_DATE_ISO = Date.prototype.toISOString
export const NANOSECONDS_PER_SECOND = 1_000_000_000n
const SECONDS_PER_MINUTE = 60
const SECONDS_PER_HOUR = 3_600
const SECONDS_PER_DAY = 86_400n
const GREGORIAN_ERA_YEARS = 400
const GREGORIAN_ERA_DAYS = 146_097
const UNIX_EPOCH_CIVIL_DAYS = 719_468
const TIMESTAMP = /^(?<year>[0-9]{4})-(?<month>[0-9]{2})-(?<day>[0-9]{2})T(?<hour>[0-9]{2}):(?<minute>[0-9]{2}):(?<second>[0-9]{2})(?:\.(?<fraction>[0-9]{1,9}))?(?<offset>Z|[+-](?<offsetHour>[0-9]{2}):(?<offsetMinute>[0-9]{2}))$/u

function fail(): never { throw new RangeError("Exact timestamp evidence is invalid") }
function daysFromCivil(year: number, month: number, day: number): number {
  // March-based Gregorian eras keep pre-epoch calendar arithmetic integral
  const adjustedYear = year - (month <= 2 ? 1 : 0)
  const era = Math.floor(adjustedYear / GREGORIAN_ERA_YEARS)
  const yearOfEra = adjustedYear - era * GREGORIAN_ERA_YEARS
  const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1
  return era * GREGORIAN_ERA_DAYS + yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear - UNIX_EPOCH_CIVIL_DAYS
}
const MINIMUM_INSTANT = BigInt(daysFromCivil(1, 1, 1)) * SECONDS_PER_DAY * NANOSECONDS_PER_SECOND
const MAXIMUM_INSTANT = BigInt(daysFromCivil(10_000, 1, 1)) * SECONDS_PER_DAY * NANOSECONDS_PER_SECOND

export function exactIsoTimestampInstant(value: unknown): bigint {
  if (typeof value !== "string" || value.length > EXACT_ISO_TIMESTAMP_LIMITS.maximumCharacters) fail()
  const fields = TIMESTAMP.exec(value)?.groups
  if (!fields || fields.offset === undefined) fail()
  const year = Number(fields.year), month = Number(fields.month), day = Number(fields.day)
  const hour = Number(fields.hour), minute = Number(fields.minute), second = Number(fields.second)
  const offsetHour = fields.offset === "Z" ? 0 : Number(fields.offsetHour)
  const offsetMinute = fields.offset === "Z" ? 0 : Number(fields.offsetMinute)
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth || hour > 23 || minute > 59 || second > 59 || offsetHour > 23 || offsetMinute > 59) fail()
  const offset = (offsetHour * SECONDS_PER_MINUTE + offsetMinute) * SECONDS_PER_MINUTE * (fields.offset.startsWith("-") ? -1 : 1)
  const seconds = BigInt(daysFromCivil(year, month, day)) * SECONDS_PER_DAY + BigInt(hour * SECONDS_PER_HOUR + minute * SECONDS_PER_MINUTE + second - offset)
  const instant = seconds * NANOSECONDS_PER_SECOND + BigInt((fields.fraction ?? "").padEnd(9, "0"))
  if (instant < MINIMUM_INSTANT || instant >= MAXIMUM_INSTANT) fail()
  return instant
}
export function normalizeExactIsoTimestamp(value: unknown): string {
  const instant = exactIsoTimestampInstant(value)
  let seconds = instant / NANOSECONDS_PER_SECOND
  let fraction = instant % NANOSECONDS_PER_SECOND
  if (fraction < 0n) { seconds -= 1n; fraction += NANOSECONDS_PER_SECOND }
  const prefix = NATIVE_DATE_ISO.call(new NATIVE_DATE(Number(seconds) * 1_000)).slice(0, -5)
  const digits = fraction.toString().padStart(9, "0").replace(/0+$/u, "").padEnd(3, "0")
  return `${prefix}.${digits}Z`
}
