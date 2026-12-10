// What a person's words answer. "those sound good", "yes" and "option 2" mean
// nothing alone: they answer what the session said before them. So when a
// person's entry is captured, however it arrives (typed in a native session,
// imported from an outside harness's transcript), it is linked by an `answers`
// edge (@yaks/kernel) to each reply the session gave since that person last
// spoke, the newest few. Whoever reads the words later (a brief, a knock,
// memory_around) reads them with what they answer (@yaks/memory ./quote.ts).
//
// Since the person last spoke, not just the newest reply: a turn a notice
// started may end on a status line after the proposal the person is
// answering, and the person saw both.

import { after } from '@yaks/fp'
import { link } from '@yaks/edge'
import { ANSWERS } from '@yaks/memory'
import type { Bundle, Comp, Eid } from '@yaks/graph'
import type { Hook } from '@yaks/graph/plugin'
import { line } from '@yaks/query'
import type { Vocab } from '@yaks/vocab'
import { said } from './answer.ts'
import { kinded, seqOf, textOf } from './state.ts'
import { NOT_INPUT, theirs } from './theirs.ts'

/** How many replies one entry answers at most: the newest. */
export let REPLIES = 3

// How far back one entry looks for the person's previous words, among the
// lines with words that are no tool's result.
let BACK = 200

// What the lines before are judged by: their place, their words, their kind.
let JUDGED = [
  ...new Set([
    'entry',
    'created',
    'content',
    'output',
    'system',
    'heard',
    'delivery',
    'intake',
    ...NOT_INPUT,
    ...kinded(),
  ]),
]

/** A person's own words, typed into the session: not a system line, a
 * stranger's, a child's receipt, nor words taken in from a knock or letter
 * (those answer what they reply to where they were written). */
export let spoken = (b: Bundle): boolean =>
  theirs(b) && !b.system && !b.heard && !b.delivery && !b.intake

/** A reply worth answering: a model's words, not a blank break between its
 * tool calls. */
let reply = (b: Bundle): boolean => said(b) && !!textOf(b).trim()

/** Who wrote an entry: its `created.by`, as an import states it, or else the
 * writer of the batch it arrives in, before the graph stamps it. */
export let writer = (b: Bundle): string =>
  String((b.created as Comp | undefined)?.by ?? b.$actor?.by ?? '')

/**
 * The replies the words at `i` answer: those since their writer's words
 * before them, the newest {@link REPLIES}, oldest first. `entries` are one
 * transcript's, in order.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { answered } from './answering.ts'
 * let at = (eid: string, b: object) => ({ entity: { eid }, ...b })
 * let lines = [
 *   at('a', { content: { body: 'Any goals?' }, created: { by: 'jeff' } }),
 *   at('p', { content: { body: 'I propose four' }, output: {} }),
 *   at('n', { content: { body: 'T-1 ended' }, notice: {} }),
 *   at('s', { content: { body: 'T-1 is rerunning' }, output: {} }),
 *   at('h', { content: { body: 'Carry on' }, created: { by: 'harness' } }),
 *   at('y', { content: { body: 'those sound good' }, created: { by: 'jeff' } }),
 * ]
 * equal(answered(lines, 5).map((b) => b.entity.eid), ['p', 's'])
 * equal(answered(lines, 0), [])
 * ```
 */
export let answered = (entries: Bundle[], i: number): Bundle[] => {
  let by = writer(entries[i])
  let since = entries.slice(0, i).findLastIndex((b) =>
    spoken(b) && writer(b) == by
  )
  return entries.slice(since + 1, i).filter(reply).slice(-REPLIES)
}

let entry = (b: Bundle) => b.entry as Comp | undefined

/**
 * The precondition hook that links each new entry of a person's words (its
 * {@link writer} is a person) to the replies it answers ({@link answered}),
 * read from the transcript before it
 * and the batch itself, which an import writes many lines at once in. Runs
 * after sequencing, so each entry has its place.
 */
export let answering: Hook = (bundles, tx, _err, ctx) => {
  let vocab = (ctx?.graph as { vocab?: Vocab } | undefined)?.vocab
  if (!vocab?.comp(ANSWERS) || !vocab.comp('edge')) return bundles
  let judged = JUDGED.filter((c) => vocab.comp(c))
  let words = bundles.filter((b) =>
    !b.$delete && entry(b)?.session && seqOf(b) && spoken(b)
  )
  if (!words.length) return bundles
  let writers = [...new Set(words.map(writer).filter(Boolean))]
  if (!writers.length) return bundles
  return after(
    tx.get([...words.map((b) => b.entity.eid), ...writers], [
      'entry',
      'person',
    ]),
    (stored) => {
      let had = new Set(
        stored.filter((b) => b.entry).map((b) => b.entity.eid),
      )
      let people = new Set(
        stored.filter((b) => b.person).map((b) => b.entity.eid),
      )
      let fresh = words.filter((b) =>
        !had.has(b.entity.eid) && people.has(writer(b))
      )
      let links: Bundle[] = []
      let each = fresh.map((b) => () => {
        let session = String(entry(b)!.session), seq = seqOf(b)
        return after(
          tx.read(
            line`.entry.session=${session}&.entry.seq<${seq}&.content&!result&.order=-entry.seq&.limit=${BACK}`,
            undefined,
            judged,
          ),
          (before) => {
            let batch = bundles.filter((o) =>
              entry(o)?.session == session && seqOf(o) && seqOf(o) < seq
            )
            let ids = new Set(batch.map((o) => o.entity.eid))
            let lines = [
              ...before.filter((o) => !ids.has(o.entity.eid)),
              ...batch,
            ]
              .toSorted((x, y) => seqOf(x) - seqOf(y))
            for (let r of answered([...lines, b], lines.length)) {
              links.push(link(b.entity.eid, ANSWERS, r.entity.eid as Eid))
            }
          },
        )
      })
      let run = each.reduce<void | Promise<void>>(
        (prior, next) => after(prior, next),
        undefined,
      )
      return after(run, () => [...bundles, ...links])
    },
  )
}
