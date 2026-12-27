// Try independently anchored nights in order. Output remains private until the
// whole inventory has been consumed and the witness is checked again.
import type { Evidence } from './exclusions.ts'
import { restore } from './restore.ts'
import type { Anchor, Destination, Inventory, Restored, Root } from './types.ts'

export type Candidate = { root: Root; anchor: Pick<Anchor, 'read'> }
export type Recovery = {
  candidates: readonly Candidate[]
  source: string
  compatibility: string
  destination: Pick<Destination, 'get'>
  evidence?: Evidence
  now?: () => number
}

/** A private attempt, never a serving target. `discard` must remove the
 * attempt; if it fails, stop rather than trying another night over its bytes. */
export type Attempt<T> = {
  stage(copy: Restored): Promise<T>
  discard(): Promise<void>
}

/** Return the first fully staged night. One that could not copy everything
 * counts, with `inventory.missing` saying so: a store that can never be copied
 * must not cost every other one. The caller owns promotion
 * and must keep traffic and effects off until it has reconciled pending work. */
export let recover = async <T>(
  options: Recovery,
  identity: string,
  start: (inventory: Inventory) => Promise<Attempt<T>>,
  rejected: (root: Root, error: unknown) => void = () => {},
): Promise<{ root: Root; inventory: Inventory; value: T }> => {
  let now = options.now ?? Date.now
  for (let { root, anchor } of options.candidates) {
    let attempt: Attempt<T> | undefined
    try {
      let copy = await restore(
        root,
        options,
        options.destination,
        anchor,
        identity,
        options.evidence,
        now,
      )
      let { entries, inventory, exclusions } = copy, complete = false
      let read = async function* () {
        for await (let entry of entries) yield entry
        complete = true
      }
      attempt = await start(inventory)
      let value = await attempt.stage({ ...copy, entries: read() })
      if (!complete) throw new Error('backup inventory was not fully read')
      if (Date.parse(inventory.expiresAt) <= now()) {
        throw new Error('backup expired')
      }
      if (
        exclusions && options.evidence && inventory.cut &&
        await options.evidence.witness.through(inventory.cut.ledger) !==
          exclusions.through
      ) {
        throw new Error('backup exclusion witness moved during restore')
      }
      return { root, inventory, value }
    } catch (error) {
      await attempt?.discard()
      rejected(root, error)
    }
  }
  throw new Error('no complete, unexpired backup could be restored')
}
