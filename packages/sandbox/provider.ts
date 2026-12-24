// Sandbox lifecycle is independent of computer connections and session defaults.
// A resource id is allocated before provisioning and kept while its writable storage is in the trash.
import type { Workspace } from '@yaks/machine'
import { CallError } from '@yaks/tools/errors'

/** A durable sandbox locator; address is never a computer connection address. */
export type SandboxRef = { id: string; address?: string }
/** Initial provenance is not a backup of subsequent edits. */
export type SandboxRequest = SandboxRef & {
  from?: string
  /** The Git branch `from` is checked out on. */
  branch?: string
  image?: string
}
/** Puts the commit a request names in its new workspace's root. Called again
 * after an interruption, so it finishes what an earlier call began. */
export type Prepare = (
  request: SandboxRequest,
  workspace: Workspace,
  root: string,
) => Promise<void>
/** Where a host's sandboxes get their code: the commit a request that names
 * none starts from, and what puts a commit in a new workspace. */
export type SandboxSource = { tip: () => Promise<string>; prepare: Prepare }
/** A connection to the existing sandbox filesystem. Placement is held by the
 * sandbox's workspace row, not inferred from this connection's implementation. */
export type SandboxConnection = {
  workspace: Workspace
  root?: string
  address?: string
  /** What the host could not put in the sandbox, in words for whoever works in
   * it. The sandbox runs without it. */
  missing?: string
}
/** One exported file, read inside the sandbox, not through a host symlink. */
export type SandboxFile = { path: string; bytes: Uint8Array }
/** The provider retained this id in trash. A fresh request needs another id.
 * It refuses the caller: a sandbox released under a running command answers
 * that command with this, not a defect. */
export class SandboxReleased extends CallError {
  constructor(message: string) {
    super('missing', message)
    this.name = 'SandboxReleased'
  }
}

/** Configured sandbox lifecycle on an explicit computer (or a backend that
 * cannot disclose placement). connect never creates a replacement resource.
 * dispose retains writable storage in recoverable trash; restore returns it.
 * Neither operation purges storage. Both tolerate repeated calls with the same id. */
export type SandboxProvider = {
  /** A provider may report a retained, released id with {@link SandboxReleased}. */
  request?: (request: SandboxRequest) => Promise<SandboxConnection>
  /** A provider may report a released id with {@link SandboxReleased}. */
  connect(ref: SandboxRef): Promise<SandboxConnection>
  dispose(ref: SandboxRef): Promise<void>
  restore?(ref: SandboxRef): Promise<void>
  export(ref: SandboxRef, paths: string[]): AsyncIterable<SandboxFile>
}

/** Export names are relative and stay inside the sandbox's default directory. */
export let exportPath = (path: string): string => {
  if (
    !path || path.startsWith('/') || path.includes('\0') ||
    path.split('/').some((p) => p == '..' || p == '.')
  ) {
    throw new Error('Sandbox export paths must be relative without . or ..')
  }
  return path
}
