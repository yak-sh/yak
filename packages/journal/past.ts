// Read an entity's snapshot from its component versions, not from the
// journal's attribution rows. The journal still identifies the transaction
// and can supply attribution for a deletion or a no-op write.
import type { Bundle, Comp, Graph, ReadOpts } from '@yaks/graph'
import { comps, dead, TOMBSTONE } from '@yaks/graph/bundle'
import type { Query, Visibility } from '@yaks/graph/storage'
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
  (await graph.storage.read(and(present('_tx'), eq('_tx.seq', seq)), opts))[0]

// The delete may be attributed to a different writer from the one whose
// transaction opened the tombstone's version.
let deletion = async (
  graph: Graph,
  eid: string,
  at: number,
  sql: Statements,
  opts: ReadOpts,
) => {
  let [change] = await graph.storage.read(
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
    let [row] = await graph.storage.get([tx], ['_tx'], opts)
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

// Versions and transactions are read past the scope, so a scoped reader is
// told of them only what the store admits now, as a read of the live row is:
// the components it may see of the entity, and references to entities it may.
let screen = async (
  graph: Graph,
  b: Bundle,
  { entity, components = {} }: Visibility,
): Promise<Bundle> => {
  let admits = async (eids: string[], q: Query) =>
    new Set(
      (await graph.storage.get(eids, [], { visibility: { entity: q } }))
        .map((row) => row.entity.eid),
    )
  let out = { ...b }
  for (let [name, q] of Object.entries(components)) {
    if (out[name] && !(await admits([b.entity.eid], q)).size) delete out[name]
  }
  if (!entity) return out
  let refs = comps(out).flatMap(([name, value]) =>
    graph.vocab.props(name).flatMap((prop) => {
      let to = (value as Comp | null)?.[prop]
      return graph.vocab.prop(name, prop)?.category == 'ref' &&
          typeof to == 'string'
        ? [{ name, prop, to }]
        : []
    })
  )
  if (!refs.length) return out
  let seen = await admits([...new Set(refs.map((r) => r.to))], entity)
  for (let { name, prop, to } of refs) {
    if (!seen.has(to)) out[name] = { ...out[name] as Comp, [prop]: null }
  }
  return out
}

/** One entity at a journal transaction eid, or just before its last deletion.
 * A reader whose scope admits the entity now sees its past version with the
 * components and references that scope hides left out. */
export let readPast = async (
  graph: Graph,
  sql: Statements | undefined,
  id: string,
  at: string | undefined,
  opts: ReadOpts,
): Promise<PastAnswer> => {
  let versions = sql?.versions
  if (!sql || !versions || sql.mode) return { state: 'fallback' }
  let { visibility } = graph.scope(opts)
  let trusted: ReadOpts = { signal: opts.signal, keyed: opts.keyed }
  let eid = (await graph.address([id], undefined, opts)).get(id) ?? id
  let [live] = await graph.get([eid], undefined, opts)
  if (!live) return { state: 'missing' }
  let grave = at == null && dead(live)
    ? versions.of({ eids: [eid], comps: [TOMBSTONE] }).find((v) => !v.to)
    : undefined
  let tx = at != null
    ? (await graph.storage.get([at], ['_tx'], trusted))[0]
    : grave?.from != null
    ? await deletion(graph, eid, grave.from, sql, trusted)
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
  let past: Bundle = { ...answer.held, entity: live.entity }
  if (visibility) {
    past = await screen(graph, past, visibility)
    // A scope shows a transaction by the changes the journal tells of it.
    // Where those rows are gone, a version the reader may see that began or
    // ended there says it wrote this entity.
    if (at != null && !(await graph.get([at], ['_tx'], opts)).length) {
      let moved = spans.filter((v) =>
        (v.from == when || v.to == when) &&
        syncOf(graph.vocab, v.comp) != 'none'
      )
      let [wrote] = await graph.answer([
        await screen(graph, {
          entity: live.entity,
          ...Object.fromEntries(moved.map((v) => [v.comp, v.value])),
        }, visibility),
      ], opts)
      if (!wrote || !comps(wrote).length) return { state: 'missing' }
    }
    tx = await screen(graph, tx, visibility)
  }
  let [checked] = await graph.answer([past], opts)
  if (!checked) return { state: 'missing' }
  let held = Object.fromEntries(
    Object.keys(answer.held).flatMap((name) =>
      checked[name] != null ? [[name, checked[name] as Comp]] : []
    ),
  )
  return { ...answer, tx, held }
}
