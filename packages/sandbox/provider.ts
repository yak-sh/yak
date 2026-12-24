// Sandbox lifecycle is independent of computer connections and session defaults.
// A resource id is allocated before provisioning and kept while its writable storage is in the trash.
export type {
  Prepare,
  SandboxConnection,
  SandboxFile,
  SandboxProvider,
  SandboxRef,
  SandboxRequest,
  SandboxSource,
} from '@yaks/host/sandboxes'
import { CallError } from '@yaks/tools/errors'

/** The provider retained this id in trash. A fresh request needs another id.
 * It refuses the caller: a sandbox released under a running command answers
 * that command with this, not a defect. */
export class SandboxReleased extends CallError {
  constructor(message: string) {
    super('missing', message)
    this.name = 'SandboxReleased'
  }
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
