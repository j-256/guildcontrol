import assert from "node:assert/strict"
import fs, { chmodSync, linkSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs"
import { syncBuiltinESMExports } from "node:module"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import test from "node:test"

import * as hostFile from "../src/host-file.js"

function fixture(context: test.TestContext) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "guildcontrol-host-bytes-")))
  context.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, "config.toml")
  writeFileSync(file, "original = 'private-fixture'\r\n", { mode: 0o600 })
  return { directory, file }
}

function rawApi() {
  assert.equal(typeof hostFile.readHostBytePresentSnapshot, "function", "present-only bounded raw host snapshots are available")
  return hostFile
}

async function publicationApi() {
  const api = await import("../src/host-file-publication.js").catch(() => null)
  assert.equal(typeof api?.publishHostFileBytes, "function", "host byte publication shares the existing guarded transaction")
  return api!
}

function validate(bytes: Buffer): string {
  assert.ok(bytes.length >= 2)
  return bytes.toString("utf8")
}

test("raw snapshot validates private non-JSON bytes before final stable metadata proof", context => {
  const { file } = fixture(context)
  const api = rawApi()
  const snapshot = api.readHostBytePresentSnapshot(file, validate)
  assert.equal(snapshot.document, "original = 'private-fixture'\r\n")
  assert.deepEqual(snapshot.bytes, readFileSync(file))
  snapshot.bytes.fill(0)
  assert.throws(() => api.readHostBytePresentSnapshot(file, bytes => {
    const text = bytes.toString("utf8")
    writeFileSync(file, "changed = 'same-read-callback'\n")
    return text
  }), /changed while it was read/u)
})

test("raw snapshots retain present-only path, mode, link and byte bounds before validation", context => {
  const { directory, file } = fixture(context)
  const api = rawApi()
  let callbacks = 0
  const inspect = () => { callbacks++; return undefined }
  assert.throws(() => api.readHostBytePresentSnapshot(join(directory, "missing.toml"), inspect), /not found/u)
  chmodSync(file, 0o644)
  assert.throws(() => api.readHostBytePresentSnapshot(file, inspect), /group or world access/u)
  chmodSync(file, 0o600)
  const linked = join(directory, "linked.toml")
  linkSync(file, linked)
  assert.throws(() => api.readHostBytePresentSnapshot(file, inspect), /exactly one hard link/u)
  unlinkSync(linked)
  symlinkSync(file, linked)
  assert.throws(() => api.readHostBytePresentSnapshot(linked, inspect), /symbolic links/u)
  writeFileSync(file, "x")
  assert.throws(() => api.readHostBytePresentSnapshot(file, inspect), /size/u)
  writeFileSync(file, Buffer.alloc(hostFile.HOST_JSON_MAX_BYTES + 1, 0x61))
  assert.throws(() => api.readHostBytePresentSnapshot(file, inspect), /size/u)
  assert.equal(callbacks, 0)
})

test("raw byte update retains exact original private backup and performs independent readback", async context => {
  const { directory, file } = fixture(context)
  const api = rawApi()
  const publication = await publicationApi()
  const original = readFileSync(file)
  const snapshot = api.readHostBytePresentSnapshot(file, validate)
  const desiredBytes = Buffer.from("new = 'selected-fixture'\r\n")
  let verified = 0
  const result = publication.withHostChangeLock(directory, basename(file), () => publication.publishHostFileBytes({
    snapshot, desiredBytes,
    readSnapshot: (target, options) => api.readHostByteSnapshot(target, validate, options),
    verify: target => { verified++; assert.deepEqual(readFileSync(target), desiredBytes); return "matched" },
    mapReport: (verification, backupFile) => ({ verification, backupFile }),
  }))
  assert.equal(verified, 1)
  assert.equal(result.verification, "matched")
  assert.ok(result.backupFile)
  assert.deepEqual(readFileSync(result.backupFile), original)
  assert.equal(statSync(result.backupFile).mode & 0o777, 0o600)
  assert.deepEqual(readFileSync(file), desiredBytes)
  assert.deepEqual(readdirSync(directory).sort(), [basename(result.backupFile), basename(file)].sort())
  assert.deepEqual(snapshot.bytes, original)
  assert.deepEqual(desiredBytes, Buffer.from("new = 'selected-fixture'\r\n"))
  snapshot.bytes.fill(0)
  desiredBytes.fill(0)
})

test("raw no-op verifies exact bytes without creating artifacts", async context => {
  const { directory, file } = fixture(context)
  const api = rawApi()
  const publication = await publicationApi()
  const snapshot = api.readHostBytePresentSnapshot(file, validate)
  let verified = 0
  const result = publication.withHostChangeLock(directory, basename(file), () => publication.publishHostFileBytes({
    snapshot, desiredBytes: snapshot.bytes,
    readSnapshot: (target, options) => api.readHostByteSnapshot(target, validate, options),
    verify: () => { verified++; return true },
    mapReport: (verification, backupFile) => ({ verification, backupFile }),
  }))
  assert.equal(verified, 1)
  assert.deepEqual(result, { verification: true, backupFile: undefined })
  assert.deepEqual(readdirSync(directory), [basename(file)])
  snapshot.bytes.fill(0)
})

test("raw publication restores original after semantic failure and preserves foreign writers", async context => {
  const { directory, file } = fixture(context)
  const api = rawApi()
  const publication = await publicationApi()
  const original = readFileSync(file)
  for (const foreign of [false, true]) {
    const snapshot = api.readHostBytePresentSnapshot(file, validate)
    assert.throws(() => publication.withHostChangeLock(directory, basename(file), () => publication.publishHostFileBytes({
      snapshot, desiredBytes: Buffer.from("replacement = true\n"),
      readSnapshot: (target, options) => api.readHostByteSnapshot(target, validate, options),
      verify: target => {
        if (foreign) writeFileSync(target, "foreign = 'must-survive'\n")
        throw new Error("synthetic semantic disagreement")
      },
      mapReport: () => undefined,
    })), foreign ? /could not be verified or rolled back/u : /was rolled back/u)
    assert.deepEqual(readFileSync(file), foreign ? Buffer.from("foreign = 'must-survive'\n") : original)
    const backups = readdirSync(directory).filter(name => name.includes(".backup."))
    assert.equal(backups.length, foreign ? 1 : 0)
    if (foreign) assert.deepEqual(readFileSync(join(directory, backups[0]!)), original)
    snapshot.bytes.fill(0)
  }
})

test("shared lock refuses contention and asynchronous callbacks before execution", async context => {
  const { directory, file } = fixture(context)
  const publication = await publicationApi()
  let called = 0
  assert.throws(() => publication.withHostChangeLock(directory, basename(file), async () => { called++; return true }), /synchronous/u)
  assert.equal(called, 0)
  assert.deepEqual(readdirSync(directory), [basename(file)])
  publication.withHostChangeLock(directory, basename(file), () => {
    assert.throws(() => publication.withHostChangeLock(directory, basename(file), () => { called++ }), /locked by another installation operation/u)
  })
  assert.equal(called, 0)
  assert.throws(() => publication.withHostChangeLock(directory, basename(file), () => Promise.resolve(true)), /synchronous/u)
  assert.deepEqual(readdirSync(directory), [basename(file)])
})

test("raw validation and publication refuse async semantic callbacks before mutation", async context => {
  const { directory, file } = fixture(context)
  const api = rawApi()
  const publication = await publicationApi()
  let called = 0
  assert.throws(() => api.readHostBytePresentSnapshot(file, async () => { called++; return true }), /synchronous/u)
  const snapshot = api.readHostBytePresentSnapshot(file, validate)
  const original = readFileSync(file)
  assert.throws(() => publication.publishHostFileBytes({
    snapshot, desiredBytes: Buffer.from("replacement = true\n"),
    readSnapshot: (target, options) => api.readHostByteSnapshot(target, validate, options),
    verify: async () => { called++; return true },
    mapReport: () => undefined,
  }), /synchronous/u)
  assert.equal(called, 0)
  assert.deepEqual(readFileSync(file), original)
  assert.deepEqual(readdirSync(directory), [basename(file)])
  snapshot.bytes.fill(0)
})

test("raw publication refuses oversized desired bytes before callbacks or artifacts", async context => {
  const { directory, file } = fixture(context)
  const api = rawApi()
  const publication = await publicationApi()
  const snapshot = api.readHostBytePresentSnapshot(file, validate)
  let callbacks = 0
  assert.throws(() => publication.publishHostFileBytes({
    snapshot, desiredBytes: Buffer.alloc(hostFile.HOST_JSON_MAX_BYTES + 1, 0x61),
    readSnapshot: (target, options) => { callbacks++; return api.readHostByteSnapshot(target, validate, options) },
    verify: () => { callbacks++; return true },
    mapReport: () => { callbacks++; return undefined },
  }), /bounded JSON file size/u)
  assert.equal(callbacks, 0)
  assert.deepEqual(readFileSync(file), snapshot.bytes)
  assert.deepEqual(readdirSync(directory), [basename(file)])
  snapshot.bytes.fill(0)
})

test("raw publication rechecks exact original state after creating its backup", async context => {
  const { directory, file } = fixture(context)
  const api = rawApi()
  const publication = await publicationApi()
  const snapshot = api.readHostBytePresentSnapshot(file, validate)
  let reads = 0
  assert.throws(() => publication.withHostChangeLock(directory, basename(file), () => publication.publishHostFileBytes({
    snapshot, desiredBytes: Buffer.from("replacement = true\n"),
    readSnapshot: (target, options) => {
      const fresh = api.readHostByteSnapshot(target, validate, options)
      if (++reads === 1) writeFileSync(file, "external = 'before-backup'\n")
      return fresh
    },
    verify: () => assert.fail("stale publication must not reach semantic readback"),
    mapReport: () => undefined,
  })), /changed after the reviewed plan/u)
  assert.equal(reads, 2)
  assert.equal(readFileSync(file, "utf8"), "external = 'before-backup'\n")
  assert.deepEqual(readdirSync(directory), [basename(file)])
  snapshot.bytes.fill(0)
})

test("raw publication reports uncertain recovery when its exact backup disappears", async context => {
  const { directory, file } = fixture(context)
  const api = rawApi()
  const publication = await publicationApi()
  const snapshot = api.readHostBytePresentSnapshot(file, validate)
  assert.throws(() => publication.withHostChangeLock(directory, basename(file), () => publication.publishHostFileBytes({
    snapshot, desiredBytes: Buffer.from("replacement = true\n"),
    readSnapshot: (target, options) => api.readHostByteSnapshot(target, validate, options),
    verify: () => {
      const backup = readdirSync(directory).find(name => name.includes(".backup."))
      assert.ok(backup)
      unlinkSync(join(directory, backup))
      throw new Error("synthetic lost backup")
    },
    mapReport: () => undefined,
  })), /could not be verified or rolled back/u)
  assert.equal(readFileSync(file, "utf8"), "replacement = true\n")
  assert.deepEqual(readdirSync(directory), [basename(file)])
  snapshot.bytes.fill(0)
})

test("raw and JSON snapshots preserve legacy document and binding equivalence", context => {
  const { file } = fixture(context)
  writeFileSync(file, '{"then":1,"private":"unrelated"}\n')
  const api = rawApi()
  const json = api.readHostJsonSnapshot(file)
  const raw = api.readHostBytePresentSnapshot(file, bytes => JSON.parse(bytes.toString("utf8")) as unknown)
  assert.deepEqual(json, raw)
  if (json.state === "present") json.bytes.fill(0)
  raw.bytes.fill(0)
})

test("raw snapshot zeros its owned bytes when validation or final stability fails", context => {
  const { file } = fixture(context)
  const api = rawApi()
  for (const mutate of [false, true]) {
    let captured: Buffer | undefined
    assert.throws(() => api.readHostBytePresentSnapshot(file, bytes => {
      captured = bytes
      if (mutate) writeFileSync(file, "different = 'post-validation'\n")
      else throw new Error("private synthetic validator detail")
      return true
    }), mutate ? /changed while it was read/u : /Unable to inspect host configuration file/u)
    assert.ok(captured)
    assert.ok(captured.every(byte => byte === 0))
  }
})

test("raw no-op catches semantic-time external edits without creating backups", async context => {
  const { directory, file } = fixture(context)
  const api = rawApi()
  const publication = await publicationApi()
  const snapshot = api.readHostBytePresentSnapshot(file, validate)
  assert.throws(() => publication.withHostChangeLock(directory, basename(file), () => publication.publishHostFileBytes({
    snapshot, desiredBytes: snapshot.bytes,
    readSnapshot: (target, options) => api.readHostByteSnapshot(target, validate, options),
    verify: () => { writeFileSync(file, "external = 'no-op-readback'\n"); return true },
    mapReport: () => assert.fail("changed no-op must not return success"),
  })), /changed after the reviewed plan/u)
  assert.equal(readFileSync(file, "utf8"), "external = 'no-op-readback'\n")
  assert.deepEqual(readdirSync(directory), [basename(file)])
  snapshot.bytes.fill(0)
})

test("publication never adopts a foreign same-byte inode during initial readback or recovery", async context => {
  const api = rawApi()
  const publication = await publicationApi()
  for (const present of [true, false]) for (const failRead of [true, false]) {
    const { directory, file } = fixture(context)
    const original = readFileSync(file)
    if (!present) unlinkSync(file)
    const snapshot = api.readHostByteSnapshot(file, validate, { allowAbsent: true })
    const desiredBytes = Buffer.from("replacement = true\n")
    const foreign = join(directory, "foreign.toml")
    writeFileSync(foreign, desiredBytes, { mode: 0o600 })
    const foreignInode = statSync(foreign).ino
    let reads = 0, verified = 0
    assert.throws(() => publication.withHostChangeLock(directory, basename(file), () => publication.publishHostFileBytes({
      snapshot, desiredBytes,
      readSnapshot: (target, options) => {
        if (++reads === (present ? 3 : 2)) {
          assert.notEqual(statSync(target).ino, foreignInode)
          renameSync(foreign, target)
          if (failRead) throw new Error("synthetic first published read failure")
        }
        return api.readHostByteSnapshot(target, validate, options)
      },
      verify: () => { verified++; return true },
      mapReport: () => true,
    })), /could not be verified or rolled back/u)
    assert.equal(verified, 0)
    assert.equal(statSync(file).ino, foreignInode)
    assert.deepEqual(readFileSync(file), desiredBytes)
    const backups = readdirSync(directory).filter(name => name.includes(".backup."))
    assert.equal(backups.length, present ? 1 : 0)
    if (present) assert.deepEqual(readFileSync(join(directory, backups[0]!)), original)
    if (snapshot.state === "present") snapshot.bytes.fill(0)
    desiredBytes.fill(0)
  }
})

test("publication refuses a replaced temporary inode and preserves the foreign artifact", async context => {
  const { directory, file } = fixture(context)
  const api = rawApi()
  const publication = await publicationApi()
  const original = readFileSync(file)
  const snapshot = api.readHostBytePresentSnapshot(file, validate)
  const desiredBytes = Buffer.from("replacement = true\n")
  const foreign = join(directory, "foreign.toml")
  writeFileSync(foreign, desiredBytes, { mode: 0o600 })
  const foreignInode = statSync(foreign).ino
  let replacedTemporary: string | undefined
  assert.throws(() => publication.withHostChangeLock(directory, basename(file), () => publication.publishHostFileBytes({
    snapshot, desiredBytes,
    readSnapshot: (target, options) => {
      const fresh = api.readHostByteSnapshot(target, validate, options)
      if (replacedTemporary === undefined) {
        const temporary = readdirSync(directory).find(name => name.endsWith(".tmp"))
        assert.ok(temporary)
        replacedTemporary = join(directory, temporary)
        assert.notEqual(statSync(replacedTemporary).ino, foreignInode)
        renameSync(foreign, replacedTemporary)
      }
      return fresh
    },
    verify: () => assert.fail("foreign temporary must never be published"),
    mapReport: () => true,
  })), /temporary file changed before publication/u)
  assert.deepEqual(readFileSync(file), original)
  assert.ok(replacedTemporary)
  assert.equal(statSync(replacedTemporary).ino, foreignInode)
  assert.deepEqual(readFileSync(replacedTemporary), desiredBytes)
  assert.equal(readdirSync(directory).filter(name => name.includes(".backup.")).length, 0)
  snapshot.bytes.fill(0)
  desiredBytes.fill(0)
})

test("no-op verifies the prepared full binding before and after semantic review", async context => {
  const api = rawApi()
  const publication = await publicationApi()
  for (const replaceAt of ["initial-read", "semantic-review"]) {
    const { directory, file } = fixture(context)
    const snapshot = api.readHostBytePresentSnapshot(file, validate)
    const foreign = join(directory, "foreign.toml")
    writeFileSync(foreign, snapshot.bytes, { mode: 0o600 })
    const foreignInode = statSync(foreign).ino
    assert.notEqual(String(foreignInode), snapshot.binding.file.inode)
    let reads = 0, verified = 0
    assert.throws(() => publication.withHostChangeLock(directory, basename(file), () => publication.publishHostFileBytes({
      snapshot, desiredBytes: snapshot.bytes,
      readSnapshot: (target, options) => {
        if (++reads === 1 && replaceAt === "initial-read") renameSync(foreign, target)
        return api.readHostByteSnapshot(target, validate, options)
      },
      verify: target => {
        verified++
        if (replaceAt === "semantic-review") renameSync(foreign, target)
        return true
      },
      mapReport: () => assert.fail("foreign same-byte no-op must not report success"),
    })), /changed after the reviewed plan/u)
    assert.equal(verified, replaceAt === "initial-read" ? 0 : 1)
    assert.equal(statSync(file).ino, foreignInode)
    assert.deepEqual(readFileSync(file), snapshot.bytes)
    assert.deepEqual(readdirSync(directory), [basename(file)])
    snapshot.bytes.fill(0)
  }
})

test("failed exclusive writes preserve foreign temp and backup replacements", async context => {
  const api = rawApi()
  const publication = await publicationApi()
  for (const kind of [".tmp", ".backup."]) {
    const { directory, file } = fixture(context)
    const snapshot = api.readHostBytePresentSnapshot(file, validate)
    const foreign = join(directory, "foreign.toml")
    writeFileSync(foreign, "foreign = 'write-failure'\n", { mode: 0o600 })
    const foreignInode = statSync(foreign).ino
    const originalFsync = fs.fsyncSync
    let replaced: string | undefined
    fs.fsyncSync = descriptor => {
      const opened = fs.fstatSync(descriptor)
      const candidate = readdirSync(directory).find(name => name.includes(kind))
      if (replaced === undefined && opened.isFile() && candidate !== undefined) {
        const artifact = join(directory, candidate)
        if (statSync(artifact).ino === opened.ino) {
          replaced = artifact
          assert.notEqual(opened.ino, foreignInode)
          renameSync(foreign, artifact)
          throw new Error("synthetic fsync failure after foreign replacement")
        }
      }
      originalFsync(descriptor)
    }
    syncBuiltinESMExports()
    try {
      assert.throws(() => publication.withHostChangeLock(directory, basename(file), () => publication.publishHostFileBytes({
        snapshot, desiredBytes: Buffer.from("replacement = true\n"),
        readSnapshot: (target, options) => api.readHostByteSnapshot(target, validate, options),
        verify: () => assert.fail("failed artifact write must not publish"),
        mapReport: () => true,
      })), /Unable to write private host configuration artifact/u)
    } finally {
      fs.fsyncSync = originalFsync
      syncBuiltinESMExports()
    }
    assert.ok(replaced)
    assert.deepEqual(readFileSync(file), snapshot.bytes)
    assert.equal(fs.existsSync(replaced), true, "foreign artifact must survive failed-write cleanup")
    assert.equal(statSync(replaced).ino, foreignInode)
    assert.equal(readFileSync(replaced, "utf8"), "foreign = 'write-failure'\n")
    assert.deepEqual(readdirSync(directory).sort(), [basename(file), basename(replaced)].sort())
    snapshot.bytes.fill(0)
  }
})

test("completed backup cleanup and recovery never adopt a foreign backup inode", async context => {
  const api = rawApi()
  const publication = await publicationApi()
  for (const recovery of [false, true]) {
    const { directory, file } = fixture(context)
    const snapshot = api.readHostBytePresentSnapshot(file, validate)
    const desiredBytes = Buffer.from("replacement = true\n")
    const foreign = join(directory, "foreign.toml")
    writeFileSync(foreign, snapshot.bytes, { mode: 0o600 })
    const foreignInode = statSync(foreign).ino
    let backup: string | undefined, reads = 0
    const replaceBackup = () => {
      const name = readdirSync(directory).find(name => name.includes(".backup."))
      assert.ok(name)
      backup = join(directory, name)
      assert.notEqual(statSync(backup).ino, foreignInode)
      renameSync(foreign, backup)
      throw new Error("synthetic failure after completed backup replacement")
    }
    assert.throws(() => publication.withHostChangeLock(directory, basename(file), () => publication.publishHostFileBytes({
      snapshot, desiredBytes,
      readSnapshot: (target, options) => {
        if (++reads === 2 && !recovery) replaceBackup()
        return api.readHostByteSnapshot(target, validate, options)
      },
      verify: () => { assert.equal(recovery, true); return replaceBackup() },
      mapReport: () => assert.fail("foreign backup must not produce success"),
    })), recovery ? /could not be verified or rolled back/u : /backup cleanup is uncertain/u)
    assert.ok(backup)
    assert.equal(fs.existsSync(backup), true)
    assert.equal(statSync(backup).ino, foreignInode)
    assert.deepEqual(readFileSync(backup), snapshot.bytes)
    assert.deepEqual(readFileSync(file), recovery ? desiredBytes : snapshot.bytes)
    assert.deepEqual(readdirSync(directory).sort(), [basename(file), basename(backup)].sort())
    snapshot.bytes.fill(0)
    desiredBytes.fill(0)
  }
})

test("lock release preserves a foreign replacement and reports cleanup failure", async context => {
  const publication = await publicationApi()
  for (const sameBytes of [false, true]) {
    const { directory, file } = fixture(context)
    const lock = join(directory, `.${basename(file)}.guildcontrol.lock`)
    const retained = join(directory, "retained-original-lock")
    const foreign = join(directory, "foreign-lock")
    const bytes = sameBytes ? "" : "foreign-lock-owner"
    writeFileSync(foreign, bytes, { mode: 0o600 })
    const foreignInode = statSync(foreign).ino
    let called = 0
    assert.throws(() => publication.withHostChangeLock(directory, basename(file), () => {
      called++
      assert.notEqual(statSync(lock).ino, foreignInode)
      renameSync(lock, retained)
      renameSync(foreign, lock)
      return true
    }), /operation or lock cleanup failed/u)
    assert.equal(called, 1)
    assert.equal(statSync(lock).ino, foreignInode)
    assert.equal(readFileSync(lock, "utf8"), bytes)
    assert.equal(readFileSync(retained, "utf8"), "")
    assert.throws(() => publication.withHostChangeLock(directory, basename(file), () => assert.fail("foreign lock must block reacquisition")), /locked by another installation operation/u)
    assert.equal(statSync(lock).ino, foreignInode)
  }
})

test("lock acquisition failure preserves foreign or unproven lock paths", async context => {
  const publication = await publicationApi()
  for (const phase of ["lock-sync", "directory-sync", "identity"]) {
    const { directory, file } = fixture(context)
    const lock = join(directory, `.${basename(file)}.guildcontrol.lock`)
    const retained = join(directory, "retained-original-lock")
    const foreign = join(directory, "foreign-lock")
    writeFileSync(foreign, "foreign-lock-owner", { mode: 0o600 })
    const foreignInode = statSync(foreign).ino
    const originalFsync = fs.fsyncSync, originalFstat = fs.fstatSync
    let injected = false, called = 0
    fs.fsyncSync = descriptor => {
      const opened = originalFstat(descriptor)
      if (!injected && (phase === "lock-sync" && opened.isFile() || phase === "directory-sync" && opened.isDirectory())) {
        injected = true
        renameSync(lock, retained)
        renameSync(foreign, lock)
        throw new Error("synthetic lock acquisition sync failure")
      }
      originalFsync(descriptor)
    }
    if (phase === "identity") fs.fstatSync = (() => { injected = true; throw new Error("synthetic unavailable lock identity") }) as typeof fs.fstatSync
    syncBuiltinESMExports()
    try {
      assert.throws(() => publication.withHostChangeLock(directory, basename(file), () => { called++; return true }), /Unable to lock host configuration/u)
    } finally {
      fs.fsyncSync = originalFsync
      fs.fstatSync = originalFstat
      syncBuiltinESMExports()
    }
    assert.equal(injected, true)
    assert.equal(called, 0)
    assert.equal(fs.existsSync(lock), true)
    if (phase !== "identity") {
      assert.equal(statSync(lock).ino, foreignInode)
      assert.equal(readFileSync(lock, "utf8"), "foreign-lock-owner")
      assert.equal(readFileSync(retained, "utf8"), "")
    } else assert.equal(readFileSync(lock, "utf8"), "")
  }
})
