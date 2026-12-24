// What a host's config says about its sandboxes and what it lends them, and
// the interface a sandbox adapter answers (@yaks/sandbox). Sandbox lifecycle
// is independent of computer connections and session defaults.
import type { Workspace } from '@yaks/machine'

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
/** Configured sandbox lifecycle on an explicit computer (or a backend that
 * cannot disclose placement). connect never creates a replacement resource.
 * dispose retains writable storage in recoverable trash; restore returns it.
 * Neither operation purges storage. Both tolerate repeated calls with the same id. */
export type SandboxProvider = {
  /** A provider may report a retained, released id with `SandboxReleased`. */
  request?: (request: SandboxRequest) => Promise<SandboxConnection>
  /** A provider may report a released id with `SandboxReleased`. */
  connect(ref: SandboxRef): Promise<SandboxConnection>
  dispose(ref: SandboxRef): Promise<void>
  restore?(ref: SandboxRef): Promise<void>
  export(ref: SandboxRef, paths: string[]): AsyncIterable<SandboxFile>
}

/** A configured adapter and its explicit computer; omitted only for backends
 * which cannot disclose placement. Never inferred from the executing host. */
export type SandboxBinding = { provider: SandboxProvider; machine?: string }
export type SandboxBindings = Record<string, SandboxBinding>
/** Serializable adapter selection, separate from the module that connects it. */
export type Configuration = {
  providers?: Record<
    string,
    SandboxBinding | {
      use: string
      machine?: string
      with?: Record<string, unknown>
    }
  >
}
