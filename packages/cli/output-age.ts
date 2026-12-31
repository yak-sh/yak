// A tool's output leaves this host's graph once it is old enough: the rule is
// @yaks/tools/expire's, the erasing @yaks/sqlite/erase's, and this lends the
// one to the other. Upkeep runs it where the config gives @yaks/tools
// `expire: {days}`; without that nothing is ever deleted.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { BindOpts, Driver } from '@yaks/sql'
import { erase, eraseTrash, type Keeper, sweep, warm } from '@yaks/sqlite/erase'
import { eraseFiles } from '@yaks/sqlite/erase-files'
import type { Holder } from '@yaks/sqlite/archive'
import type { Blobs } from '@yaks/blob'
import { line } from '@yaks/query'
import { drained } from '@yaks/sqlite/owe'
import { unit } from '@yaks/sqlite/unit'
import { CUT } from '@yaks/fts'
import {
  answeredRow,
  expire,
  type Expired,
  type Field,
  marking,
  outputFields,
  resting,
  written,
} from '@yaks/tools/expire'
import { sleep } from '@yaks/fp'

/** Runs a body when no other body given to it is running. */
export type Turn = <T>(body: () => Promise<T>) => Promise<T>

/** One turn shared by whatever writes packs and whatever empties them. */
export let turns = (): Turn => {
  let last: Promise<unknown> = Promise.resolve()
  return (body) => {
    let mine = last.then(body)
    last = mine.catch(() => {})
    return mine
  }
}

export type OutputAge = {
  graph: Graph
  driver: Driver
  opts: BindOpts
  /** every column that may name a text (@yaks/blob `holders`) */
  holders: Holder[]
  days: number
  /** where files are kept; one that can't remove an object keeps them all */
  files?: Pick<Blobs, 'remove'>
  /** take a piece of these entities' long texts out of a search index ahead of
   * the write that clears them; false when none is left */
  shed?: (eids: string[]) => boolean
  turn?: Turn
  /** whether the WAL holds more than it is kept to; each window waits for it
   * to be cut back (@yaks/sqlite/owe `drained`) */
  full?: () => boolean
  now?: () => number
}

/** What a pass did: live rows, saved deletions, and the texts and files let go
 * of. */
export type Aged = {
  live: Expired
  saved: Expired
  freed: number
  files: number
}

/** One pass over live rows and saved deletions, then the texts only they
 * named. With `check` it counts and writes nothing. */
export let expireOutput = async (
  o: OutputAge,
  { signal, check }: { signal?: AbortSignal; check?: boolean } = {},
): Promise<Aged> => {
  let { graph: g, driver, days } = o
  let now = (o.now ?? Date.now)()
  let also = g.plugins.flatMap((p): Keeper[] =>
    p.erase && p.naming
      ? [{
        erase: (eids, fields) => p.erase!(g, eids, fields),
        naming: (values, ids, but) => p.naming!(g, values, ids, but),
        ...p.namingSince && { namingSince: () => p.namingSince!(g) },
      }]
      : []
  )
  let on = { driver, vocab: g.vocab, opts: o.opts, also }
  let mark = marking(days, new Date(now).toISOString())
  let marked = (sizes: Record<string, number>) => ({ expired: mark(sizes) })
  let room = () => drained(o.full, { signal })
  let live = await expire({
    graph: g,
    days,
    now: () => now,
    erase: async (patches: Bundle[], fields: Field[]) => {
      let long = patches
        .filter((b) => Number((b.expired as Comp).size) > CUT)
        .map((b) => b.entity.eid)
      while (long.length && o.shed && !signal?.aborted) {
        let since = performance.now()
        if (!unit(driver, () => o.shed!(long))) break
        await sleep(resting(performance.now() - since), signal)
      }
      await room()
      if (signal?.aborted) return 0
      warm(
        on,
        patches.map((b) => b.entity.eid),
        [...new Set(patches.flatMap((b) => Object.keys(b)))],
      )
      let began = performance.now()
      await g.storage.tx((tx) =>
        erase(
          on,
          patches.map((b) => b.entity.eid),
          fields,
          marked,
          () => void (tx.book ?? tx.patch)(patches),
        )
      )
      return performance.now() - began
    },
  }, { signal, check })
  let saved = await eraseTrash(on, {
    before: new Date(now - days * 864e5).toISOString(),
    goes: answeredRow,
    fields: outputFields(g.vocab),
    mark: marked,
    rest: resting,
    room,
    signal,
    check,
  })
  let files = 0
  if (!check && !signal?.aborted && g.vocab.comp('artifact')) {
    let remove = o.files?.remove
    // Words that link to a file name it too, unless a tool returned them.
    let spared = async (sha: string) =>
      (await g.get([sha])).some(written) ||
      (await g.rows(
          line`${sha} !result !context_output .limit=1 .fields=entity.eid`,
        )).length > 0
    if (remove) {
      files = await eraseFiles(on, {
        file: { comp: 'artifact', prop: 'address' },
        holders: o.holders,
        mark: () => ({
          expired: { at: new Date(now).toISOString(), days },
        }),
        spared,
        tx: async (body) =>
          await g.storage.tx((tx) =>
            body((shas) =>
              void (tx.book ?? tx.patch)(
                shas.map((eid) => ({ entity: { eid }, artifact: null })),
              )
            )
          ),
        remove,
        signal,
      })
    }
  }
  let freed = 0
  let turn = o.turn ?? ((body) => body())
  while (!check && !signal?.aborted) {
    let did = await turn(() =>
      sweep(driver, o.holders, { also, rest: resting, room, signal })
    )
    if (!did) break
    freed += did.freed
  }
  return { live, saved, freed, files }
}

let DAY = 24 * 60 * 60 * 1000

/** A pass a day until `signal` aborts. One that fails is told, and the next
 * carries on from what is left. */
export let outputAging = async (
  o: OutputAge,
  { signal, report, idle = DAY }: {
    signal: AbortSignal
    report?: (error: unknown, work: string) => void
    idle?: number
  },
): Promise<void> => {
  while (!signal.aborted) {
    try {
      await expireOutput(o, { signal })
    } catch (error) {
      report?.(error, 'expire tool output')
    }
    await sleep(idle, signal)
  }
}
