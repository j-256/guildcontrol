import assert from "node:assert/strict"
import test from "node:test"

async function version() {
  const value = await import("../src/host-launcher-version.js").catch(() => null)
  assert.ok(value, "Host launcher version normalization and precedence must exist")
  return value
}
test("host launcher versions preserve exact bounded SemVer without coercion", async () => {
  const v = await version()
  for (const value of ["0.0.0", "2.3.9", "22.15.0-alpha.1+build.000", "999999999999999999999999.0.0", `1.0.0+${"x".repeat(250)}`]) assert.equal(v.normalizeHostLauncherVersion(value), value)
  let callbacks = 0
  for (const value of [null, undefined, 1, { toString() { callbacks += 1; return "2.3.9" } }, "v2.3.9", "latest", "guildctl@2.3.9", "2.3", "02.3.9", "2.03.9", "2.3.09", "2.3.9-01", "2.3.9-a..b", "2.3.9+", "2.3.9+a..b", "2.3.9-", " 2.3.9", "2.3.9\n", "2.3.9+bad_name", "2.3.9-\u00e9", `2.3.9+${"x".repeat(256)}`]) assert.throws(() => v.normalizeHostLauncherVersion(value))
  assert.equal(callbacks, 0)
})
test("host launcher SemVer precedence uses exact numeric and ASCII prerelease rules", async () => {
  const v = await version()
  const ordered = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0", "1.0.1", "1.1.0", "2.0.0"]
  for (let i = 0; i < ordered.length; i++) for (let j = 0; j < ordered.length; j++) assert.equal(v.compareHostLauncherVersions(ordered[i]!, ordered[j]!), i < j ? -1 : i > j ? 1 : 0)
  assert.equal(v.compareHostLauncherVersions("1.0.0+A", "1.0.0+B"), 0)
  assert.equal(v.compareHostLauncherVersions("999999999999999999999998.0.0", "999999999999999999999999.0.0"), -1)
  assert.equal(v.compareHostLauncherVersions("1.0.0-999999999999999999999999", "1.0.0-1000000000000000000000000"), -1)
  assert.equal(v.compareHostLauncherVersions("1.0.0-1", "1.0.0-A"), -1)
  assert.equal(v.compareHostLauncherVersions("1.0.0-A", "1.0.0-a"), -1)
})
