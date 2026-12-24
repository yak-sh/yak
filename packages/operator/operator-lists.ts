/**
 * The lists a person's MCP servers offer a space's Operator page, as the rows
 * the page graph's door answers (yaks.app's reach-door.ts). No store holds
 * them: each read asks the servers again.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { VocabDoc } from '@yaks/vocab'
import listsJson from './vocab/operator-lists.vocab.json' with { type: 'json' }

export let listWords: VocabDoc = listsJson as VocabDoc

/** One thing that needs the person: what it is called, what it asks of
 * them in a line, and the choices it offers, the recommended one first. */
export type Ask = {
  eid: string
  title: string
  ask: string
  choices: { label: string; description: string }[]
}

/** One list as its server answered it, or why it answered none: `off` says
 * so in the platform's words. `asks` are the rows an answer gave, `lines` the
 * words of an answer that gave none. The read's wait is the page's
 * `machine_wait` (@yaks/workerd/timing). */
export type Listed = {
  server: string
  title: string
  waits: boolean
  asks: Ask[]
  lines: string[]
  off?: string
}

/** How many rows of `lists` wait on the person: those of the lists that
 * wait, on the side's one bell beside their Updates. */
export let waitsOf = (lists: Listed[]): number =>
  lists.reduce((n, l) => n + (l.waits ? l.asks.length : 0), 0)

let HEAD = '.operatorList.space='

/** The lists the person's servers offer in the space `eid`. */
export let operatorLists = (eid: string): string => HEAD + eid

/** The space an `operatorLists` line asks about, or undefined for another
 * line. */
export let listsSpace = (line: string): string | undefined =>
  line.startsWith(HEAD) ? line.slice(HEAD.length) : undefined

/**
 * `lists` as `person`'s rows in the space `space`, in order.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { listRows, listsIn } from '@yaks/operator/operator-lists'
 * let list = { server: 'mcp:a', title: 'Working now', waits: false, asks: [], lines: ['One'] }
 * let off = { ...list, title: 'Spend', lines: [], off: 'it did not answer' }
 * let rows = listRows('ada', 'club', [list, off])
 * equal(listsIn(rows.toReversed(), 'club'), [list, off])
 * equal(listsIn(rows, 'barn'), [])
 * ```
 */
export let listRows = (
  person: string,
  space: string,
  lists: Listed[],
): Bundle[] =>
  lists.map(({ off, ...list }, rank) => ({
    entity: { eid: derivedEid(`operatorList|${person}|${space}|${rank}`) },
    operatorList: { space, rank, ...list, off: off ?? '' },
  }))

/** The lists of the space `space` that `rows` hold, in order. */
export let listsIn = (rows: Bundle[], space: string): Listed[] =>
  rows.flatMap((r) => {
    let list = r.operatorList as
      | (Listed & { space: string; rank: number })
      | undefined
    return list?.space == space ? [list] : []
  }).toSorted((a, b) => a.rank - b.rank)
    .map(({ server, title, waits, asks, lines, off }) => ({
      server,
      title,
      waits,
      asks: asks ?? [],
      lines: lines ?? [],
      ...off ? { off } : {},
    }))
