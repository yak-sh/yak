// What was erased after a backup's cut, kept outside the source account so a
// restore leaves it out. Each exclusion is sealed and uploaded like a backup
// part, and its exact version is recorded by a witness independent of both the
// source and the destination.
//
// Sequence numbers are contiguous and the witness never loses its tail, so an
// exclusion that expired or went missing is always noticed.
import { type Clock, system } from '@yaks/fp'
import { decode, encode, reading, sealer, writing } from './objects.ts'
import type { Cut, Destination, Root } from './types.ts'

/** What was erased, by an id that outlives renames and moves. The source says
 * what each `kind` means. */
export type Address = { kind: string; id: string }

/** One committed erasure. `seq` counts up from 1 with no gaps, and `id` stays
 * the same on every retry. */
export type Exclusion = {
  seq: number
  id: string
  at: number
  addresses: Address[]
}

/** Where one exclusion was uploaded. It names no address. */
export type Receipt = { seq: number; id: string; root: Root }

/** The independent record of a ledger. `through` is its last sequence number,
 * which never goes down. `record` appends the next receipt in one step, accepts
 * a repeat of the same `seq` and `id`, and refuses anything else. */
export type Witness = {
  through(ledger: string): Promise<number>
  get(ledger: string, seq: number): Promise<Receipt | undefined>
  record(ledger: string, receipt: Receipt): Promise<void>
}

/** Where a restore reads exclusions. */
export type Evidence = {
  destination: Pick<Destination, 'get'>
  witness: Pick<Witness, 'through' | 'get'>
}

/** Every address erased after a cut, up to `through`. */
export type Exclusions = {
  through: number
  addresses: readonly Address[]
  omits(kind: string, id: string): boolean
}

type Sealed = { format: 1; ledger: string; event: Exclusion }

let DAY = 86_400_000

/** How long an exclusion is kept from its upload, unless told otherwise. */
export let HOLD_MS: number = 24 * DAY

let named = (value: unknown): value is string =>
  typeof value == 'string' && value != ''
let count = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0

/** Whether an address is among these. Kinds never share ids. */
export let omitting = (
  addresses: Iterable<Address>,
): Exclusions['omits'] => {
  let kinds = new Map<string, Set<string>>()
  for (let { kind, id } of addresses) {
    kinds.set(kind, (kinds.get(kind) ?? new Set()).add(id))
  }
  return (kind, id) => kinds.get(kind)?.has(id) ?? false
}

let checked = (event: Exclusion): Exclusion => {
  if (
    !count(event?.seq) || !event.seq || !named(event.id) || !count(event.at) ||
    !Array.isArray(event.addresses) || !event.addresses.length ||
    !event.addresses.every((a) => named(a?.kind) && named(a.id))
  ) throw new Error('invalid backup exclusion')
  return event
}

let tailOf = async (witness: Pick<Witness, 'through'>, ledger: string) => {
  let tail = await witness.through(ledger)
  if (!count(tail)) throw new Error('invalid backup exclusion tail')
  return tail
}

/** Upload exclusions, one at a time and in order. Resolves once the witness has
 * the receipt; until then the source keeps the event and sends it again. */
export let publishing = (
  ledger: string,
  destination: Pick<Destination, 'put'>,
  witness: Witness,
  recipients: readonly string[],
  { clock = system, holdMs = HOLD_MS }: { clock?: Clock; holdMs?: number } = {},
): (event: Exclusion) => Promise<void> => {
  let age = sealer(recipients)
  return async (event) => {
    let { seq, id } = checked(event)
    let tail = await tailOf(witness, ledger)
    if (seq > tail + 1) throw new Error('an earlier backup exclusion is unsent')
    if (seq <= tail) {
      // The receipt landed and its answer was lost.
      if ((await witness.get(ledger, seq))?.id == id) return
      throw new Error('another backup exclusion holds this sequence number')
    }
    let until = new Date(clock.now() + holdMs).toISOString()
    let write = writing(age, destination, until, clock)
    let root = await write(
      encode({ format: 1, ledger, event } satisfies Sealed),
    )
    await witness.record(ledger, { seq, id, root })
  }
}

/** Read every exclusion after a cut. Throws unless each one up to the witness's
 * tail is there and intact. */
export let exclusionsSince = async (
  { ledger, through: from }: Cut,
  { destination, witness }: Evidence,
  identity: string,
): Promise<Exclusions> => {
  let read = reading(identity, destination)
  let addresses: Address[] = []
  let through = await tailOf(witness, ledger)
  if (through < from) {
    throw new Error('the backup exclusion witness is behind the cut')
  }
  for (let seq = from + 1; seq <= through; seq++) {
    let receipt = await witness.get(ledger, seq)
    if (!receipt || receipt.seq !== seq) {
      throw new Error(`backup exclusion ${seq} has no receipt`)
    }
    let sealed = decode<Sealed>(await read(receipt.root))
    let event = checked(sealed?.event)
    if (
      sealed.format !== 1 || sealed.ledger !== ledger || event.seq !== seq ||
      event.id !== receipt.id
    ) throw new Error(`backup exclusion ${seq} does not match its receipt`)
    for (let address of event.addresses) addresses.push(address)
    // What landed while these were read counts too.
    if (seq == through) {
      let latest = await tailOf(witness, ledger)
      if (latest < through) {
        throw new Error('backup exclusion witness went backwards')
      }
      through = latest
    }
  }
  return { through, addresses, omits: omitting(addresses) }
}
