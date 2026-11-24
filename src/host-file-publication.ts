import { randomUUID } from "node:crypto"
import {
  closeSync,
  constants as fsConstants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { basename, dirname, resolve } from "node:path"

import { ConfigurationError } from "./errors.js"
import {
  HOST_JSON_MIN_BYTES,
  HOST_JSON_MAX_BYTES,
  assertHostFileSynchronousCallback,
  invokeHostFileSynchronous,
  readHostBytePresentSnapshot,
  type HostBytePresentSnapshot,
  type HostByteSnapshot,
  type HostFileBinding,
} from "./host-file.js"
import { stableString } from "./normalize.js"

const PRIVATE_FILE_MODE = 0o600

type HostFileIdentity = Pick<HostFileBinding, "device" | "inode">
interface OwnedHostFileArtifact { readonly file: string; readonly identity: HostFileIdentity }

export type HostByteSnapshotReader = (
  file: string,
  options?: { readonly allowAbsent?: boolean },
) => HostByteSnapshot

export interface HostFilePublicationOptions<Verification, Report> {
  readonly snapshot: HostByteSnapshot
  readonly desiredBytes: Buffer
  readonly readSnapshot: HostByteSnapshotReader
  readonly verify: (file: string) => Verification
  readonly mapReport: (verification: Verification, backupFile?: string) => Report
}

function isNodeError(error: unknown, code: string): boolean {
  return error instanceof Error
    && "code" in error
    && (error as NodeJS.ErrnoException).code === code
}

function syncDirectory(directory: string): void {
  if (process.platform === "win32") return
  let fileDescriptor: number | undefined
  try {
    fileDescriptor = openSync(directory, fsConstants.O_RDONLY)
    fsyncSync(fileDescriptor)
  } catch (error) {
    throw new ConfigurationError("Unable to sync host configuration directory", { cause: error })
  } finally {
    if (fileDescriptor !== undefined) closeSync(fileDescriptor)
  }
}

function assertOwnedArtifact(file: string, identity: HostFileIdentity): void {
  const current = lstatSync(file, { bigint: true })
  if (!current.isFile() || current.dev.toString() !== identity.device || current.ino.toString() !== identity.inode) {
    throw new ConfigurationError("Host configuration artifact ownership did not verify")
  }
}

function writeExclusivePrivateFile(file: string, bytes: Buffer, mode = PRIVATE_FILE_MODE): HostFileIdentity {
  let created = false
  let identity: HostFileIdentity | undefined
  let fileDescriptor: number | undefined
  const errors: unknown[] = []
  try {
    const noFollow = typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0
    fileDescriptor = openSync(
      file,
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | noFollow,
      PRIVATE_FILE_MODE,
    )
    created = true
    const metadata = fstatSync(fileDescriptor, { bigint: true })
    identity = Object.freeze({ device: metadata.dev.toString(), inode: metadata.ino.toString() })
    writeFileSync(fileDescriptor, bytes)
    if (process.platform !== "win32") fchmodSync(fileDescriptor, mode)
    fsyncSync(fileDescriptor)
  } catch (error) {
    errors.push(error)
  }
  if (fileDescriptor !== undefined) {
    try {
      closeSync(fileDescriptor)
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length > 0) {
    if (created && identity !== undefined) {
      try {
        assertOwnedArtifact(file, identity)
        unlinkSync(file)
      } catch {
        // Preserve an unproven artifact while the primary error remains authoritative
      }
    }
    throw new ConfigurationError("Unable to write private host configuration artifact", {
      cause: errors.length === 1
        ? errors[0]
        : new AggregateError(errors, "Multiple host configuration writes failed"),
    })
  }
  return identity!
}

export function withHostChangeLock<Value>(
  directory: string,
  targetName: string,
  operation: () => Value,
): Value {
  assertHostFileSynchronousCallback(operation)
  const lock = resolve(directory, `.${targetName}.guildcontrol.lock`)
  let fileDescriptor: number | undefined
  let lockIdentity: HostFileIdentity | undefined
  try {
    const noFollow = typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0
    fileDescriptor = openSync(
      lock,
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | noFollow,
      PRIVATE_FILE_MODE,
    )
    const metadata = fstatSync(fileDescriptor, { bigint: true })
    lockIdentity = Object.freeze({ device: metadata.dev.toString(), inode: metadata.ino.toString() })
    fsyncSync(fileDescriptor)
    syncDirectory(directory)
  } catch (error) {
    if (fileDescriptor !== undefined) {
      try {
        closeSync(fileDescriptor)
      } catch {
        // The fixed lock error below avoids exposing filesystem details
      }
      if (lockIdentity !== undefined) {
        try {
          assertOwnedArtifact(lock, lockIdentity)
          unlinkSync(lock)
        } catch {
          // Preserve a foreign or unproven lock while the fixed error remains authoritative
        }
      }
    }
    if (isNodeError(error, "EEXIST")) {
      throw new ConfigurationError(
        "Host configuration is locked by another installation operation; after an interrupted apply, verify that no apply is running before removing its sibling lock and replanning",
      )
    }
    throw new ConfigurationError("Unable to lock host configuration", { cause: error })
  }

  let result: Value | undefined
  let operationError: unknown
  try {
    result = invokeHostFileSynchronous(operation)
  } catch (error) {
    operationError = error
  }
  const cleanupErrors: unknown[] = []
  try {
    closeSync(fileDescriptor)
  } catch (error) {
    cleanupErrors.push(error)
  }
  try {
    if (lockIdentity === undefined) {
      throw new ConfigurationError("Host configuration lock ownership is unavailable")
    }
    assertOwnedArtifact(lock, lockIdentity)
    unlinkSync(lock)
  } catch (error) {
    cleanupErrors.push(error)
  }
  try {
    syncDirectory(directory)
  } catch (error) {
    cleanupErrors.push(error)
  }
  if (operationError !== undefined || cleanupErrors.length > 0) {
    if (operationError !== undefined && cleanupErrors.length === 0) throw operationError
    throw new ConfigurationError("Host configuration operation or lock cleanup failed", {
      cause: new AggregateError(
        [operationError, ...cleanupErrors].filter((error) => error !== undefined),
        "Host configuration operation or cleanup failed",
      ),
    })
  }
  return result as Value
}

function snapshotsMatch(left: HostByteSnapshot, right: HostByteSnapshot): boolean {
  if (left.state !== right.state) return false
  if (stableString(left.binding) !== stableString(right.binding)) return false
  return left.state === "absent"
    || (right.state === "present" && left.bytes.equals(right.bytes))
}

function assertTargetUnchanged(snapshot: HostByteSnapshot, readSnapshot: HostByteSnapshotReader): void {
  const current = invokeHostFileSynchronous(() => readSnapshot(snapshot.target, { allowAbsent: true }))
  try {
    if (!snapshotsMatch(snapshot, current)) {
      throw new ConfigurationError("Host configuration changed after the reviewed plan")
    }
  } finally {
    if (current.state === "present") current.bytes.fill(0)
  }
}

function originalMode(snapshot: HostBytePresentSnapshot): number {
  return Number(BigInt(snapshot.binding.file.mode) & 0o777n)
}

function createBackup(
  directory: string,
  targetName: string,
  snapshot: HostBytePresentSnapshot,
): OwnedHostFileArtifact {
  const backup = resolve(
    directory,
    `.${targetName}.guildcontrol.backup.${Date.now()}-${randomUUID()}`,
  )
  const identity = writeExclusivePrivateFile(backup, snapshot.bytes, originalMode(snapshot))
  syncDirectory(directory)
  return { file: backup, identity }
}

function sameIdentity(binding: HostFileIdentity, expected: HostFileIdentity): boolean {
  return binding.device === expected.device && binding.inode === expected.inode
}

function assertOwnedTemporary(file: string, bytes: Buffer, identity: HostFileIdentity): void {
  const temporary = readHostBytePresentSnapshot(file, () => undefined)
  try {
    if (!sameIdentity(temporary.binding.file, identity) || !temporary.bytes.equals(bytes)) {
      throw new ConfigurationError("Host configuration temporary file changed before publication")
    }
  } finally {
    temporary.bytes.fill(0)
  }
}

function readExactHostFileBinding(
  file: string,
  desiredBytes: Buffer,
  readSnapshot: HostByteSnapshotReader,
  ownedIdentity?: HostFileIdentity,
): HostFileBinding {
  const snapshot = invokeHostFileSynchronous(() => readSnapshot(file))
  try {
    if (snapshot.state !== "present" || !snapshot.bytes.equals(desiredBytes)) {
      throw new ConfigurationError("Host configuration bytes did not verify exactly")
    }
    if (ownedIdentity !== undefined && !sameIdentity(snapshot.binding.file, ownedIdentity)) {
      throw new ConfigurationError("Host configuration publication ownership did not verify")
    }
    return snapshot.binding.file
  } finally {
    if (snapshot.state === "present") snapshot.bytes.fill(0)
  }
}

function assertExactHostFileBinding(
  file: string,
  desiredBytes: Buffer,
  expectedBinding: HostFileBinding,
  readSnapshot: HostByteSnapshotReader,
): void {
  const snapshot = invokeHostFileSynchronous(() => readSnapshot(file))
  try {
    if (
      snapshot.state !== "present"
      || stableString(snapshot.binding.file) !== stableString(expectedBinding)
      || !snapshot.bytes.equals(desiredBytes)
    ) {
      throw new ConfigurationError("Host configuration changed during exact verification")
    }
  } finally {
    if (snapshot.state === "present") snapshot.bytes.fill(0)
  }
}

function verifyRestoredFile(file: string, expectedBytes: Buffer, readSnapshot: HostByteSnapshotReader): void {
  const restored = invokeHostFileSynchronous(() => readSnapshot(file))
  try {
    if (restored.state !== "present" || !restored.bytes.equals(expectedBytes)) {
      throw new ConfigurationError("Restored host configuration did not verify exactly")
    }
  } finally {
    if (restored.state === "present") restored.bytes.fill(0)
  }
}

function verifyRemovedFile(file: string, readSnapshot: HostByteSnapshotReader): void {
  const restored = invokeHostFileSynchronous(() => readSnapshot(file, { allowAbsent: true }))
  if (restored.state === "present") {
    restored.bytes.fill(0)
    throw new ConfigurationError("New host configuration could not be removed after failure")
  }
}

// The caller holds the shared sibling lock and owns cleanup of both input buffers
export function publishHostFileBytes<Verification, Report>(
  options: HostFilePublicationOptions<Verification, Report>,
): Report {
  const { snapshot, desiredBytes, readSnapshot, verify, mapReport } = options
  assertHostFileSynchronousCallback(readSnapshot)
  assertHostFileSynchronousCallback(verify)
  assertHostFileSynchronousCallback(mapReport)
  if (desiredBytes.length < HOST_JSON_MIN_BYTES || desiredBytes.length > HOST_JSON_MAX_BYTES) {
    throw new ConfigurationError("Host configuration exceeds the bounded JSON file size")
  }
  const context = { directory: dirname(snapshot.target), target: snapshot.target }
  const targetName = basename(context.target)
  let backupFile: string | undefined
  let backupIdentity: HostFileIdentity | undefined
  let publishedBinding: HostFileBinding | undefined
  let ownedIdentity: HostFileIdentity | undefined
  let temporaryFile: string | undefined
  let published = false
  try {
    if (snapshot.state === "present" && snapshot.bytes.equals(desiredBytes)) {
      assertTargetUnchanged(snapshot, readSnapshot)
      const inspection = invokeHostFileSynchronous(() => verify(context.target))
      assertTargetUnchanged(snapshot, readSnapshot)
      return invokeHostFileSynchronous(() => mapReport(inspection))
    }

    temporaryFile = resolve(
      context.directory,
      `.${targetName}.guildcontrol.${randomUUID()}.tmp`,
    )
    ownedIdentity = writeExclusivePrivateFile(temporaryFile, desiredBytes)
    assertTargetUnchanged(snapshot, readSnapshot)
    if (snapshot.state === "present") {
      const backup = createBackup(context.directory, targetName, snapshot)
      backupFile = backup.file
      backupIdentity = backup.identity
      assertTargetUnchanged(snapshot, readSnapshot)
      assertOwnedTemporary(temporaryFile, desiredBytes, ownedIdentity)
      renameSync(temporaryFile, context.target)
      temporaryFile = undefined
      published = true
    } else {
      assertOwnedTemporary(temporaryFile, desiredBytes, ownedIdentity)
      try {
        const source = temporaryFile
        linkSync(source, context.target)
        published = true
        unlinkSync(source)
        temporaryFile = undefined
      } catch (error) {
        if (isNodeError(error, "EEXIST")) {
          throw new ConfigurationError("Host configuration was created after the reviewed plan")
        }
        throw error
      }
    }
    syncDirectory(context.directory)
    publishedBinding = readExactHostFileBinding(
      context.target,
      desiredBytes,
      readSnapshot,
      ownedIdentity,
    )
    const inspection = invokeHostFileSynchronous(() => verify(context.target))
    assertExactHostFileBinding(
      context.target,
      desiredBytes,
      publishedBinding,
      readSnapshot,
    )
    return invokeHostFileSynchronous(() => mapReport(inspection, backupFile))
  } catch (error) {
    if (published) {
      try {
        if (ownedIdentity === undefined) {
          throw new ConfigurationError("Host configuration publication ownership is unavailable")
        }
        publishedBinding ??= readExactHostFileBinding(
          context.target,
          desiredBytes,
          readSnapshot,
          ownedIdentity,
        )
        assertExactHostFileBinding(
          context.target,
          desiredBytes,
          publishedBinding,
          readSnapshot,
        )
        if (snapshot.state === "present") {
          if (backupFile === undefined || backupIdentity === undefined) {
            throw new ConfigurationError("Host configuration backup is unavailable")
          }
          readExactHostFileBinding(backupFile, snapshot.bytes, readSnapshot, backupIdentity)
          renameSync(backupFile, context.target)
          backupFile = undefined
          syncDirectory(context.directory)
          verifyRestoredFile(context.target, snapshot.bytes, readSnapshot)
        } else {
          unlinkSync(context.target)
          syncDirectory(context.directory)
          verifyRemovedFile(context.target, readSnapshot)
        }
      } catch (rollbackError) {
        throw new ConfigurationError(
          "Host configuration publication could not be verified or rolled back",
          {
            cause: new AggregateError(
              [error, rollbackError],
              "Host configuration verification and rollback failed",
            ),
          },
        )
      }
      throw new ConfigurationError(
        "Published host configuration failed exact verification and was rolled back",
        { cause: error },
      )
    }
    if (backupFile !== undefined) {
      try {
        if (backupIdentity === undefined) {
          throw new ConfigurationError("Host configuration backup ownership is unavailable")
        }
        assertOwnedArtifact(backupFile, backupIdentity)
        unlinkSync(backupFile)
        backupFile = undefined
        syncDirectory(context.directory)
      } catch (cleanupError) {
        throw new ConfigurationError("Host configuration failed before publication and backup cleanup is uncertain", {
          cause: new AggregateError(
            [error, cleanupError],
            "Host configuration operation and backup cleanup failed",
          ),
        })
      }
    }
    throw error
  } finally {
    if (temporaryFile !== undefined) {
      try {
        if (ownedIdentity !== undefined) {
          assertOwnedTemporary(temporaryFile, desiredBytes, ownedIdentity)
          unlinkSync(temporaryFile)
        }
      } catch {
        // Preserve a foreign temporary replacement while the primary report remains authoritative
      }
    }
  }
}
