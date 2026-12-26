// What a backup must leave out when it is restored, recorded before anything
// erased is gone. Each erasure is an exclusion (@yaks/backup/exclusions) written
// here in the commit that claims it, numbered without a gap. The erase waits for
// this write alone: `send_erasures` (./effects.ts) publishes it later.
//
// A row stands until its exclusion is sent and its data is gone. A backup's cut
// comes before the oldest row standing, since what is still being deleted may be
// in that backup.
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { sha256, token } from '@yaks/graph/sha256'
import { type Line, line } from '@yaks/query'
import type { Cut } from '@yaks/backup'
import type { Address, Exclusion } from '@yaks/backup/exclusions'
import { erasedUpload } from '@yaks/blob/upload-erase'

/** The directory's rows, read as they stand now and written as the platform. */
export type Ledger = {
  read: (query: Line) => Bundle[] | Promise<Bundle[]>
  apply: (bundles: Bundle[], headers?: Record<string, string>) => unknown
}

/** An erasure whose data may not all be gone. `of` finds it on a retry. */
export type Unfinished = { eid: string; of: string; addresses: Address[] }

export type Outbox = {
  /** Record what is about to be erased, with `claim` in the same commit.
   * Asked again before {@link Outbox.finish}, it records only what is new. */
  record(
    of: string,
    addresses: Address[],
    claim?: Bundle[],
    headers?: Record<string, string>,
  ): Promise<void>
  /** Everything recorded for `of` is gone: rows, history and bytes. */
  finish(of: string): Promise<void>
  /** The erasures recorded before `before` and not finished. */
  unfinished(before: number): Promise<Omit<Unfinished, 'addresses'>[]>
  /** One of them, by its row. */
  at(eid: string): Promise<Unfinished | undefined>
  /** The oldest exclusion not yet sent. */
  next(): Promise<Exclusion | undefined>
  /** The exclusion with this id was published. */
  sent(id: string): Promise<void>
  /** Where a backup starting now stands in this ledger. */
  cut(ledger: string): Promise<Cut>
  /** Go on from the witness's tail in a directory restored from a backup,
   * where the restore already left out everything up to it. */
  resume(through: number): Promise<void>
}

type Row = {
  seq: number
  at: string
  of: string
  addresses: Address[]
  sent?: string | null
  done?: string | null
}

let HEAD = derivedEid('backup erasure head')
let TRIES = 10
// A row is one stored value, and a write one request body.
let PART = 1_000_000

let rowOf = (b: Bundle) => b.backup_erasure as unknown as Row
let named = ({ kind, id }: Address) => JSON.stringify([kind, id])

// Addresses in parts of at most `PART` characters.
let parted = (addresses: Address[], room: number): Address[][] => {
  let parts: Address[][] = []
  let left = 0
  for (let address of addresses) {
    let size = JSON.stringify(address).length + 1
    if (!parts.length || size > left) {
      parts.push([])
      left = room
    }
    parts.at(-1)!.push(address)
    left -= size
  }
  return parts
}

/** The outbox over the directory's rows. */
export let outbox = (
  { read, apply }: Ledger,
  { now = Date.now, room = PART }: { now?: () => number; room?: number } = {},
): Outbox => {
  let stamp = () => new Date(now()).toISOString()
  let first = async (query: Line) => (await read(query))[0]
  let tail = async () => {
    let head = await first(line`.backup_erasure_head`)
    return (head?.backup_erasure_head as Comp | undefined)?.through as
      | number
      | undefined
  }
  let moved = (from: number | undefined, through: number): Bundle => ({
    entity: { eid: HEAD },
    backup_erasure_head: { through },
    $was: { backup_erasure_head: { through: token(from) } },
  })
  // Another erasure took the number: read it again.
  let turn = async (write: () => Promise<boolean>) => {
    for (let n = 1;; n++) {
      try {
        if (await write()) return
      } catch (error) {
        if (
          n >= TRIES || !(error instanceof Stale) ||
          error.comp != 'backup_erasure_head'
        ) throw error
      }
    }
  }
  // The guard drops the mark where the row went meanwhile.
  let mark = (row: Bundle, patch: Partial<Row>): Bundle => ({
    entity: { eid: row.entity.eid },
    backup_erasure: patch,
    $was: { backup_erasure: { seq: token(rowOf(row).seq) } },
  } as Bundle)
  // Both marks are made apart, so whichever lands last removes the row.
  let settled = async (rows: Bundle[]) => {
    for (let { entity: { eid } } of rows) {
      let row = await first(line`.entity.eid=${eid}&.backup_erasure`)
      if (row && rowOf(row).sent && rowOf(row).done) {
        await apply([{ entity: { eid }, $delete: true }])
      }
    }
  }
  return {
    record: (of, addresses, claim = [], headers) =>
      turn(async () => {
        let through = await tail()
        let held = await read(
          line`.backup_erasure.of=${of}&!backup_erasure.done`,
        )
        let known = new Set(held.flatMap((b) => rowOf(b).addresses).map(named))
        let [part, ...more] = parted(
          addresses.filter((a) => !known.has(named(a))),
          room,
        )
        let seq = (through ?? 0) + 1
        let bundles: Bundle[] = [
          ...part
            ? [moved(through, seq), {
              entity: { eid: mint() },
              backup_erasure: { seq, at: stamp(), of, addresses: part },
            } as unknown as Bundle]
            : [],
          ...more.length ? [] : claim,
        ]
        if (bundles.length) await apply(bundles, headers)
        return !more.length
      }),
    finish: async (of) => {
      let rows = await read(line`.backup_erasure.of=${of}&!backup_erasure.done`)
      if (!rows.length) return
      await apply(rows.map((row) => mark(row, { done: stamp() })))
      await settled(rows)
    },
    unfinished: async (before) => {
      let rows = await read(
        line`.backup_erasure&!backup_erasure.done&.fields=backup_erasure.of,backup_erasure.at`,
      )
      let late = rows.filter((b) => Date.parse(rowOf(b).at) < before)
      return [
        ...new Map(
          late.map((
            b,
          ) => [rowOf(b).of, { eid: b.entity.eid, of: rowOf(b).of }]),
        ).values(),
      ]
    },
    at: async (eid) => {
      let row = await first(line`.entity.eid=${eid}&.backup_erasure`)
      if (!row) return
      let { of } = rowOf(row)
      let rows = await read(line`.backup_erasure.of=${of}&!backup_erasure.done`)
      if (!rows.length) return
      return { eid, of, addresses: rows.flatMap((b) => rowOf(b).addresses) }
    },
    next: async () => {
      let row = await first(
        line`.backup_erasure&!backup_erasure.sent&.order=backup_erasure.seq&.limit=1`,
      )
      if (!row) return
      let { seq, at, addresses } = rowOf(row)
      return { seq, id: row.entity.eid, at: Date.parse(at), addresses }
    },
    sent: async (id) => {
      let row = await first(line`.entity.eid=${id}&.backup_erasure`)
      if (!row) return
      await apply([mark(row, { sent: stamp() })])
      await settled([row])
    },
    cut: async (ledger) => {
      let at = now()
      // The tail first: an erasure recorded after it is read comes after it.
      let through = await tail() ?? 0
      for (
        let open of [
          line`.backup_erasure&!backup_erasure.sent&.order=backup_erasure.seq&.limit=1&.fields=backup_erasure.seq`,
          line`.backup_erasure&!backup_erasure.done&.order=backup_erasure.seq&.limit=1&.fields=backup_erasure.seq`,
        ]
      ) {
        let row = await first(open)
        if (row) through = Math.min(through, rowOf(row).seq - 1)
      }
      return { ledger, through, at }
    },
    resume: async (through) => {
      if (!Number.isSafeInteger(through) || through < 0) {
        throw new Error('invalid backup erasure tail')
      }
      await turn(async () => {
        let held = await tail()
        let old = await read(
          line`.backup_erasure&.backup_erasure.seq<=${through}&.fields=backup_erasure.seq`,
        )
        let bundles: Bundle[] = [
          ...(held ?? 0) < through ? [moved(held, through)] : [],
          ...old.map(({ entity: { eid } }) => ({
            entity: { eid },
            $delete: true as const,
          })),
        ]
        if (bundles.length) await apply(bundles)
        return true
      })
    },
  }
}

/** What finds an erase of `eids` in one of an app's stores again on a retry. */
export let rowsKey = (app: string, store: string, eids: string[]): string =>
  `${app}/${sha256(JSON.stringify(eids.toSorted()))}/${store}`

/** The app and store a {@link rowsKey} names, or nothing for a whole app,
 * space or person. */
/// rowsAt('a1/ab12/ada/notes') -> { app: 'a1', store: 'ada/notes' }
/// rowsAt('a1') -> undefined
export let rowsAt = (
  of: string,
): { app: string; store: string } | undefined => {
  let [app, hash, ...store] = of.split('/')
  return hash ? { app, store: store.join('/') } : undefined
}

/** The addresses of what an app's store erases. Each names its app too: the
 * same file in two apps has one eid, and an editor may name any eid at all. */
/// rowsErased('a1', ['ab', 'r1'], ['ab']) -> [{ kind: 'upload', id: 'a1/ab' }, { kind: 'row', id: 'a1/r1' }]
export let rowsErased = (
  app: string,
  erased: string[],
  uploads: string[],
): Address[] =>
  erased.map((eid) => ({
    kind: uploads.includes(eid) ? 'upload' : 'row',
    id: erasedUpload(app, eid),
  }))

/** The eids a {@link rowsErased} list names. */
/// rowsNamed([{ kind: 'upload', id: 'a1/ab' }, { kind: 'row', id: 'a1/r1' }]) -> ['ab', 'r1']
export let rowsNamed = (addresses: Address[]): string[] =>
  addresses.map(({ id }) => id.slice(id.indexOf('/') + 1))
