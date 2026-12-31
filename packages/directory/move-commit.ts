// The commit of one batch a store moves of its own rows (@yaks/store/moves):
// under the serving fence its kind of store writes under, in one transaction
// with the stamp that says how far the rule got.
import type { Settled } from '@yaks/sql'
import type { Rule, Stamp } from '@yaks/store/mover'
import { Unfenced } from './directory-copy.ts'
import type { StoreFences } from './store-fences.ts'

/** What a store lends the commit of its moves. */
export type MoveCommitHost = {
  /** whether the store is the directory */
  directory: () => boolean
  fences: StoreFences
  read: (key: string) => string | null
  write: (key: string, value: string) => void
  /** runs a write in the store's transaction */
  tx: <T extends Settled>(body: () => T) => T
  /** whether the store's data is kept as versions */
  versioned: () => boolean
  /** switches the store to versions, inside the transaction */
  version: () => void
  /** drops what memory holds, after a write that rolled back */
  forget: () => void
  /** composes the store again as it stood before a switch that rolled back */
  restore: (versioned: boolean) => void
}

/** Commits one store's moved batches. */
export let moveCommit = (
  host: MoveCommitHost,
): (rule: Rule, write: () => Stamp) => Promise<Stamp> =>
async (rule, write) => {
  let { fences } = host
  let name = `move ${rule.mark}`
  let was = host.versioned()
  let copy = host.directory() ? fences.copy() : undefined
  let moved = (revision = -1) =>
    fences.scope.batch.run(revision, () =>
      host.tx(() => {
        if (revision != -1) {
          if (revision < Number(host.read('directory-revision') ?? 0)) {
            throw new Unfenced('Mover')
          }
          host.write('directory-revision', String(revision))
          fences.kept(revision, [name])
        }
        let stamp = write()
        if (revision != -1) fences.released(revision)
        // The last page and the switch are one transaction, so no change falls
        // between the values and the versions.
        if (rule.versions && stamp.done && !host.versioned()) host.version()
        return stamp
      }))
  try {
    return copy
      ? await fences.fenced(copy, moved, name)
      : await fences.mutate(name, moved)
  } catch (e) {
    host.forget()
    if (host.versioned() != was) host.restore(was)
    throw e
  }
}
