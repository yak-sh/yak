// Read an entity's snapshot from its component versions, not from the
// journal's attribution rows. The journal still identifies the transaction
// and can supply attribution for a deletion or a no-op write.
import type { Bundle, Comp, Graph, ReadOpts } from '@yaks/graph'
import { dead, TOMBSTONE } from '@yaks/graph/bundle'
import type { PastAnswer } from '@yaks/inspect'
import { and, eq, limit, order, present } from '@yaks/query'
import {
  col,
  eq as is,
  select,
  type Statements,
  table,
  val,
  type Version,
} from '@yaks/sql'
import { syncOf } from '@yaks/vocab'
import { after, before } from './told.ts'

let clock = (sql: Statements, seq: number) => {
  let [tx] = sql.query(select({
    cols: ['clock', 'branch'].map((c) => col(c)),
    from: table('journal_tx'),
    where: is(col('id'), val(seq)),
  }))
  return tx && tx.branch == null ? Number(tx.clock ?? seq) : undefined
}

let txAt = async (graph: Graph, seq: number, opts: ReadOpts) =>
  (await graph.read(and(present('_tx'), eq('_tx.seq', seq)), opts))[0]

// The delete may be attributed to a different writer from the one whose
// transaction opened the tombstone's version.
let deletion = async (
  graph: Graph,
  eid: string,
  at: number,
  sql: Statements,
  opts: ReadOpts,
) => {
  let [change] = await graph.read(
    and(
      present('_change'),
      eq('_change.target', eid),
      eq('_change.component', 'entity'),
      order('-_change.tx'),
      limit(1),
    ),
    opts,
  )
  let tx = (change?._change as Comp | undefined)?.tx
  if (typeof tx == 'string') {
    let [row] = await graph.get([tx], ['_tx'], opts)
    let seq = (row?._tx as Comp | undefined)?.seq
    if (typeof seq == 'number' && clock(sql, seq) == at) return row
  }
  return await txAt(graph, at, opts)
}

// A known component can be absent from history because the store was
// configured not to keep it. Do not fill a historical hole with live values.
let omitted = (graph: Graph, live: Bundle, held: Record<string, Comp>) =>
  Object.keys(live).some((name) => {
    let word = graph.vocab.comp(name)
    return name != 'entity' && name != TOMBSTONE && word && !word.computed &&
      syncOf(graph.vocab, name) != 'none' &&
      (!word.journal || word.unjournaled?.some((c) => live[c] != null)) &&
      !['created', 'updated', 'archetype'].includes(name) &&
      !(name in held)
  })

let snapshot = (
  graph: Graph,
  live: Bundle,
  tx: Bundle,
  spans: Version[],
  at: number,
  deleted: boolean,
): PastAnswer => {
  let stood = spans.filter(deleted ? before(at) : after(at))
  if (stood.some((v) => v.comp == TOMBSTONE)) return { state: 'missing' }
  let visible = stood.filter((v) => syncOf(graph.vocab, v.comp) != 'none')
  let held = Object.fromEntries(visible.map((v) => [v.comp, v.value]))
  return {
    state: 'kept',
    tx,
    held,
    incomplete: !visible.length || visible.some((v) => v.incomplete) ||
      omitted(graph, live, held),
  }
}

/** One entity at a journal transaction eid, or just before its last deletion.
 * The version reader is not a scoped graph read; a graph with mandatory
 * visibility must use its ordinary, scoped journal queries instead. */
export let readPast = async (
  graph: Graph,
  sql: Statements | undefined,
  id: string,
  at: string | undefined,
  opts: ReadOpts,
): Promise<PastAnswer> => {
  let versions = sql?.versions
  if (!sql || !versions || sql.mode || graph.scope(opts).visibility) {
    return { state: 'fallback' }
  }
  let eid = (await graph.address([id], undefined, opts)).get(id) ?? id
  let [live] = await graph.get([eid], undefined, opts)
  if (!live) return { state: 'missing' }
  let grave = at == null && dead(live)
    ? versions.of({ eids: [eid], comps: [TOMBSTONE] }).find((v) => !v.to)
    : undefined
  let tx = at != null
    ? (await graph.get([at], ['_tx'], opts))[0]
    : grave?.from != null
    ? await deletion(graph, eid, grave.from, sql, opts)
    : undefined
  if (!tx?._tx) {
    return { state: at == null && dead(live) ? 'incomplete' : 'missing' }
  }
  let seq = (tx._tx as Comp).seq
  if (typeof seq != 'number') return { state: 'incomplete' }
  let when = clock(sql, seq)
  if (when == null) return { state: 'incomplete' }
  let spans = versions.of({ eids: [eid], since: when, until: when })
  if (!spans.length) return { state: 'incomplete' }
  let answer = snapshot(graph, live, tx, spans, when, at == null)
  if (answer.state != 'kept') return answer
  let [checked] = await graph.answer(
    [{ ...answer.held, entity: live.entity }],
    opts,
  )
  if (!checked) return { state: 'missing' }
  let held = Object.fromEntries(
    Object.keys(answer.held).flatMap((name) =>
      checked[name] != null ? [[name, checked[name] as Comp]] : []
    ),
  )
  return { ...answer, held }
}
