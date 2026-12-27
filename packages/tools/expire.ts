// What a tool returned is deleted once it is `days` old, and the record of the
// call stays: what ran, when, how it ended, how long it took and how long its
// output was (`expired`, ./vocab.json). Nothing here runs unless a host's
// config names the days.
//
// This is the rule alone: which rows hold a tool's output, and what each says
// afterwards. The host lends `erase`, which clears the fields from the live
// row and every other copy its store keeps, in one transaction with the mark
// (@yaks/sqlite/erase). So a marked row is finished, a pass cut short is
// carried on by the next, and an old transcript imported late is found too.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { Vocab } from '@yaks/vocab'
import { type Built, line, sub } from '@yaks/query'
import { sleep } from '@yaks/fp'

let DAY = 24 * 60 * 60 * 1000

/** A stored property that holds a tool's output. */
export type Field = { comp: string; prop: string }

let FIELDS: Field[] = [
  { comp: 'content', prop: 'body' },
  { comp: 'result', prop: 'value' },
  { comp: 'output', prop: 'value' },
  { comp: 'output', prop: 'images' },
  { comp: 'context_output', prop: 'body' },
  { comp: 'attachment', prop: 'artifact' },
  { comp: 'attachment', prop: 'text' },
]

/** The properties of this vocabulary that hold a tool's output, on a row that
 * is one ({@link answered}). */
export let outputFields = (vocab: Vocab): Field[] =>
  FIELDS.filter(({ comp, prop }) => vocab.prop(comp, prop))

// Beside an answer, these say somebody keeps the row for itself: a person's
// words marked as feedback, a file, something built or written down.
let WRITTEN = ['feedback', 'built', 'doc', 'memory', 'comment']
let KEPT = [...WRITTEN, 'artifact']

/** Whether somebody keeps this row for itself, whatever it came from. */
export let written = (b: Bundle): boolean => WRITTEN.some((c) => b[c])

/** The rows holding a tool's output: the result, the text a tool said, what a
 * running call had said so far, a long answer's kept copy, and a file a tool
 * returned. An attachment goes only when a call is its source: any other is a
 * person's, or a model's own. */
export let answered = (vocab: Vocab): Built => {
  let called = vocab.comp('output') && vocab.comp('call')
    ? [line`.output.source.call`]
    : []
  let arms = [
    ...['result', 'context_output', 'tool_progress']
      .filter((c) => vocab.comp(c)).map((c) => line`.${c}`),
    ...called,
  ].reduce((q, arm) => line`${sub(q)}|${sub(arm)}`)
  let filed = [line`!attachment`, ...called]
    .reduce((q, arm) => line`${sub(q)}|${sub(arm)}`)
  return KEPT.filter((c) => vocab.comp(c)).reduce<Built>(
    (q, c) => line`${sub(q)} !${c}`,
    vocab.comp('attachment')
      ? line`(${sub(arms)}) (${sub(filed)})`
      : line`(${sub(arms)})`,
  )
}

/** The same rule over a saved deletion. `wears` says whether an entity, live
 * or deleted, has a component: a text whose source is a call is a tool's, and
 * any other is what a model said, and stays. */
export let answeredRow = (
  b: Bundle,
  wears: (eid: string, comp: string) => boolean,
): boolean => {
  if (b.expired || KEPT.some((c) => b[c])) return false
  if (!b.attachment && (b.result || b.context_output || b.tool_progress)) {
    return true
  }
  let source = (b.output as Comp | undefined)?.source
  return source != null && wears(String(source), 'call')
}

let length = (v: unknown): number =>
  typeof v == 'string' ? v.length : v == null ? 0 : JSON.stringify(v).length

/** What a row says once its output is gone, from how long each field was. A
 * value beside its words is the same answer twice, so the longest counts. A
 * file has no length in characters, so its row says none. */
export let marking =
  (days: number, now: string) => (sizes: Record<string, number>): Comp => ({
    at: now,
    days,
    ...'attachment.artifact' in sizes
      ? {}
      : { size: Math.max(0, ...Object.values(sizes)) },
  })

export type Expiring = {
  graph: Pick<Graph, 'rows' | 'get' | 'vocab'>
  days: number
  /** clear `fields` from these rows and from every copy of them, writing the
   * patches in the same transaction, and answer how many milliseconds that
   * transaction took */
  erase: (patches: Bundle[], fields: Field[]) => number | Promise<number>
  now?: () => number
  /** the most rows one transaction takes */
  window?: number
  /** the most characters one transaction takes, unless one row holds more */
  most?: number
  /** how long one transaction should take, in milliseconds: each takes as many
   * rows as the last one's pace fits in it, so long texts go a few at a time */
  hold?: number
}

/** What a pass did, or with `check` would do. */
export type Expired = { read: number; rows: number; size: number }

/** How long to rest after a transaction that took `ms`: as long again, and
 * longer the further it ran past `hold`, up to five minutes. A slow one means
 * the disk or another writer is busy, so the work leaves them alone. */
/// resting(100) -> 100
/// resting(2000) -> 20000
/// resting(60000) -> 300000
export let resting = (ms: number, hold = 200): number =>
  Math.min(300_000, Math.max(5, ms * Math.max(1, ms / hold)))

// Patches in runs whose texts come to `most` characters or fewer. A longer
// text goes alone.
let portions = (patches: Bundle[], most: number): Bundle[][] => {
  let runs: Bundle[][] = [], held = 0
  for (let b of patches) {
    let size = Number((b.expired as Comp).size ?? 0)
    if (!runs.length || held + size > most) {
      runs.push([])
      held = 0
    }
    runs.at(-1)!.push(b)
    held += size
  }
  return runs
}

/** One pass over every row old enough, a window at a time with a rest as long
 * as each took. With `check` it counts and writes nothing. */
export let expire = async (
  o: Expiring,
  { signal, check, page = 5000 }: {
    signal?: AbortSignal
    check?: boolean
    page?: number
  } = {},
): Promise<Expired> => {
  let { graph: g, days, window = 25, hold = 200, most = 1 << 20 } = o
  if (!(days > 0)) throw new Error('output expires after a number of days')
  let now = (o.now ?? Date.now)()
  let before = new Date(now - days * DAY).toISOString()
  let mark = marking(days, new Date(now).toISOString())
  let fields = outputFields(g.vocab)
  let comps = [...new Set(fields.map((f) => f.comp))]
  let did: Expired = { read: 0, rows: 0, size: 0 }
  let after: string | undefined
  let size = check ? window : Math.min(window, 10)
  while (!signal?.aborted) {
    let next = after ? line`.after=${after}` : line``
    let rows = await g.rows(
      line`${
        sub(answered(g.vocab))
      } !expired .created.at<${before} .order=created.at .limit=${page} ${
        sub(next)
      } .fields=entity.eid`,
    )
    if (!rows.length) break
    let eids = rows.map((r) => String(r['entity.eid'] ?? r.eid))
    after = eids.at(-1)
    did.read += eids.length
    for (let i = 0; i < eids.length && !signal?.aborted;) {
      let since = performance.now()
      let some = eids.slice(i, i + size)
      i += some.length
      let patches = (await g.get(some, comps))
        .flatMap((b): Bundle[] => {
          let sizes: Record<string, number> = {}
          let patch: Bundle = { entity: { eid: b.entity.eid } }
          for (let { comp, prop } of fields) {
            let held = (b[comp] as Comp | undefined)?.[prop]
            if (held == null) continue
            sizes[`${comp}.${prop}`] = length(held)
            patch[comp] = { ...patch[comp] as Comp, [prop]: null }
          }
          if (!Object.keys(sizes).length) return []
          let expired = mark(sizes)
          did.rows++
          did.size += Number(expired.size ?? 0)
          return [{ ...patch, expired }]
        })
      if (check || !patches.length) continue
      for (let some of portions(patches, most)) {
        if (signal?.aborted) break
        let took = await o.erase(some, fields)
        let pace = took / some.length
        size = Math.max(1, Math.min(window, size * 2, Math.floor(hold / pace)))
        await sleep(
          Math.max(resting(took, hold), performance.now() - since),
          signal,
        )
        since = performance.now()
      }
    }
  }
  return did
}
