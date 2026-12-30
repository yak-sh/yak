import { isBody } from '../packages/blob/props.ts'
import type { Bundle, Comp, Storage } from '@yaks/graph'
import { authors, type Fields } from '@yaks/provenance/authorship'
import {
  among,
  and,
  array,
  as,
  type BindOpts,
  col,
  type Driver,
  eq,
  exists,
  type Expr,
  fn,
  isNull,
  lit,
  not,
  oneOf,
  or,
  select,
  table,
  val,
} from '@yaks/sql'
import { TRASH } from '@yaks/sqlite/trash'
import type { Vocab } from '@yaks/vocab'
import { SHAPES } from '../packages/sqlite/history-shapes.ts'
import { filled, VERSIONS } from '../packages/sqlite/trash-versions.ts'
import { stringify } from '@yaks/vocab/wire'

import { fieldsOf, type MissingField } from './content-trim-fields.ts'

let main = (of: Expr) => and(of, eq(col('$branch'), lit(0)))

export let historyOf = (
  db: Driver,
  have: Set<string>,
  write: boolean,
) => {
  let words = [
    'content',
    ...db.query(select({
      cols: [col('recorded')],
      from: table('journal_word'),
      where: eq(col('label'), val('content')),
    })).map((r) => String(r.recorded)),
  ]
  let mainTx = exists(select({
    cols: [lit(1)],
    from: table('journal_tx', 'tx'),
    where: and(
      eq(col('id', 'tx'), col('tx', 'journal_change')),
      or(isNull(col('branch', 'tx')), eq(col('branch', 'tx'), lit(0))),
    ),
  }))
  let gone = (from: string, where: Expr, index?: string) => {
    let ids = db.query(select({
      cols: [as(col('rowid'), 'rowid')],
      from: table(from, undefined, index),
      where,
      limit: lit(5001),
    })).map((r) => Number(r.rowid))
    let found = ids.length
    if (found > 5000) {
      throw new Error(
        `too many ${from} rows in one window; use a smaller window`,
      )
    }
    if (write && found) {
      db.query({ t: 'delete', from, where: among(col('rowid'), array(ids)) })
    }
    return found
  }
  return (ids: number[]) => {
    let of = oneOf(col('entity'), ids)
    let changes = and(of, oneOf(col('component'), words), mainTx)
    let fields = have.has('journal_field')
      ? gone(
        'journal_field',
        among(
          col('change'),
          select({
            cols: [col('id')],
            from: table('journal_change', undefined, 'journal_change_ent'),
            where: changes,
          }),
        ),
        'journal_field_change',
      )
      : 0
    let held = (open: boolean) => {
      let is = eq(col('$to'), lit(0))
      return gone('content$versions', main(and(of, open ? is : not(is))))
    }
    let open = held(true)
    return {
      open,
      versions: open + held(false),
      shapes: have.has(SHAPES)
        ? gone(SHAPES, main(and(of, eq(col('component'), lit('content')))))
        : 0,
      changes: gone('journal_change', changes, 'journal_change_ent'),
      fields,
    }
  }
}

let MARKERS = ['entry', 'result', 'output']

// Journal rows alone, a transaction at a time: undo replays whatever rows of a
// transaction it finds, so one cut in part would be undone in part and say
// nothing. A transaction goes whole, in one write, where every row it holds is
// main's `content` on a marked, unsaved entity; any other keeps all its rows.
/** What a marked row's text is: a tool's output already deleted for its age, a
 * tool's output still held, or words somebody said. */
export type Kind = 'expired' | 'tool' | 'words'
export let KINDS: Kind[] = ['expired', 'tool', 'words']

export let journalOf = (
  db: Driver,
  have: Set<string>,
  write: boolean,
  kinds: Kind[] = KINDS,
  reportMissing?: (field: MissingField) => void,
) => {
  let words = [
    'content',
    ...db.query(select({
      cols: [col('recorded')],
      from: table('journal_word'),
      where: eq(col('label'), val('content')),
    })).map((r) => String(r.recorded)),
  ]
  let fields = fieldsOf(db, have)
  let wears = (name: string) =>
    exists(select({
      cols: [lit(1)],
      from: table(name, 'm'),
      where: eq(col('entity', 'm'), col('entity', 'journal_change')),
    }))
  let ours = and(
    oneOf(col('component'), words),
    or(...MARKERS.filter((m) => have.has(m)).map(wears)),
    ...have.has('memory') ? [not(wears('memory'))] : [],
  )
  // A scoped past read needs the last journal row or a record of what the
  // tombstone held. Keep whole transactions touching older graves without it.
  let lost = exists(select({
    cols: [lit(1)],
    from: table(SHAPES, 'lost'),
    where: and(
      eq(col('entity', 'lost'), col('entity', 'journal_change')),
      eq(col('$branch', 'lost'), lit(0)),
      not(eq(col('component', 'lost'), lit('tombstone'))),
    ),
  }))
  let grave = have.has('tombstone')
    ? and(wears('tombstone'), ...have.has(SHAPES) ? [not(lost)] : [])
    : lit(0)
  let onBranch = exists(select({
    cols: [lit(1)],
    from: table('journal_tx', 'tx'),
    where: and(
      eq(col('id', 'tx'), col('tx', 'journal_change')),
      not(or(isNull(col('branch', 'tx')), eq(col('branch', 'tx'), lit(0)))),
    ),
  }))
  let few = <T>(rows: T[]): T[] => {
    if (rows.length > 5000) {
      throw new Error(
        'too many journal rows in one window; use a smaller window',
      )
    }
    return rows
  }
  let holding = (name: string, ids: number[], where?: Expr) =>
    have.has(name)
      ? db.query(select({
        cols: [col('entity')],
        from: table(name),
        where: and(among(col('entity'), array(ids)), ...where ? [where] : []),
      })).map((r) => Number(r.entity))
      : []
  return (ids: number[]) => {
    let mine = few(db.query(select({
      cols: [col('id'), col('tx'), col('entity')],
      from: table('journal_change', undefined, 'journal_change_ent'),
      where: and(oneOf(col('entity'), ids), oneOf(col('component'), words)),
      limit: lit(5001),
    })))
    let txs = [...new Set(mine.map((r) => Number(r.tx)))]
    let mixed = new Set(
      txs.length
        ? db.query(select({
          distinct: true,
          cols: [col('tx')],
          from: table('journal_change', undefined, 'journal_change_tx'),
          where: and(among(col('tx'), array(txs)), or(not(ours), onBranch)),
        })).map((r) => Number(r.tx))
        : [],
    )
    let unmixed = txs.filter((t) => !mixed.has(t))
    let graves = new Set(
      unmixed.length && have.has('tombstone')
        ? db.query(select({
          distinct: true,
          cols: [col('tx')],
          from: table('journal_change', undefined, 'journal_change_tx'),
          where: and(among(col('tx'), array(unmixed)), grave),
        })).map((r) => Number(r.tx))
        : [],
    )
    let { recorded, missing, rows } = fields(unmixed)
    let whole = unmixed.filter((t) => !graves.has(t) && !recorded.has(t))
    let all = unmixed.length
      ? few(db.query(select({
        cols: [col('id'), col('tx'), col('entity')],
        from: table('journal_change', undefined, 'journal_change_tx'),
        where: among(col('tx'), array(unmixed)),
        limit: lit(5001),
      })))
      : []
    let own = new Map<number, number>()
    for (let r of all) {
      let tx = Number(r.tx), id = Number(r.entity)
      own.set(tx, Math.min(id, own.get(tx) ?? id))
    }
    let allowed = new Set(whole)
    let clear = all.filter((r) => allowed.has(Number(r.tx)))
    let owners = [...new Set(clear.map((r) => Number(r.entity)))]
    let expired = new Set(holding('expired', owners))
    let tool = new Set([
      ...['result', 'context_output', 'tool_progress']
        .flatMap((c) => holding(c, owners)),
      ...have.has('call')
        ? holding(
          'output',
          owners,
          among(
            col('source'),
            select({ cols: [col('entity')], from: table('call') }),
          ),
        )
        : [],
    ])
    let kindOf = (id: number): Kind =>
      expired.has(id) ? 'expired' : tool.has(id) ? 'tool' : 'words'
    // One holding a kind not asked for stays whole too.
    let later = new Set(
      clear.filter((r) => !kinds.includes(kindOf(Number(r.entity))))
        .map((r) => Number(r.tx)),
    )
    // A transaction can reach past this page. A write takes all its rows; a
    // count takes this page's, and the others on theirs.
    let page = new Set(ids)
    let going = clear.filter((r) =>
      !later.has(Number(r.tx)) && (write || page.has(Number(r.entity)))
    )
    let changes = going.map((r) => Number(r.id))
    let count = (kind: Kind) =>
      going.filter((r) => kindOf(Number(r.entity)) == kind).length
    let fieldIds = new Set(changes)
    let gone = rows.filter((r) => fieldIds.has(Number(r.change)))
      .map((r) => Number(r.id))
    let absent = missing.filter((r) => page.has(r.entity) && !graves.has(r.tx))
    for (let field of absent) reportMissing?.(field)
    if (write && gone.length) {
      db.query({
        t: 'delete',
        from: 'journal_field',
        where: among(col('id'), array(gone)),
      })
    }
    if (write && changes.length) {
      db.query({
        t: 'delete',
        from: 'journal_change',
        where: among(col('id'), array(changes)),
      })
    }
    return {
      changes: changes.length,
      fields: gone.length,
      fieldsMissing: absent.length,
      transactionsRecorded:
        [...recorded].filter((tx) => page.has(own.get(tx)!)).length,
      transactionsCleared: new Set(
        going.filter((r) => write || page.has(own.get(Number(r.tx))!))
          .map((r) => Number(r.tx)),
      ).size,
      changesRecorded: mine.filter((r) => recorded.has(Number(r.tx))).length,
      changesMixed: mine.length -
        mine.filter((r) => !mixed.has(Number(r.tx))).length,
      changesGraves: mine.filter((r) => graves.has(Number(r.tx))).length,
      changesLater: mine.filter((r) => later.has(Number(r.tx))).length,
      ofExpired: count('expired'),
      ofTool: count('tool'),
      ofWords: count('words'),
    }
  }
}

// Seek by entity under the write lock, not by a saved high-water rowid:
// _yaks_trash can reuse rowids. No saved row of a different entity is read
// or rewritten, and only the dependent `content` link is materialized.
export let trashOf =
  (db: Driver, vocab: Vocab, opts: BindOpts, write: boolean) =>
  (ids: number[]) => {
    let rows = db.query(select({
      cols: [col('rowid'), col('entity'), col('body')],
      from: table(TRASH, undefined, '_yaks_trash_entity'),
      // Only rows naming a version count: one entity can have hundreds that don't.
      where: and(
        oneOf(col('entity'), ids),
        not(isNull(fn('json_extract', col('body'), val(`$.${VERSIONS}`)))),
      ),
      limit: lit(501),
    }))
    if (rows.length > 500) {
      throw new Error(
        'too many trash links in one window; use a smaller window',
      )
    }
    let changed = 0
    for (let row of rows) {
      let body = JSON.parse(String(row.body)) as Bundle
      let links = body[VERSIONS] as Record<string, number> | undefined
      if (!links || !Object.hasOwn(links, 'content')) continue
      let { content, ...others } = links
      // content.body is a blob address. Keep that address in trash instead of
      // copying the text; the ordinary trash reader resolves and checks it.
      let [version] = db.query(select({
        cols: [col('body')],
        from: table('content$versions'),
        where: and(
          main(eq(col('entity'), val(Number(row.entity)))),
          eq(col('$to'), val(content)),
        ),
      }))
      if (!version) {
        throw new Error(
          `trash names a missing content version on entity ${row.entity}`,
        )
      }
      let names = (body.$text ?? {}) as Record<string, unknown>
      if (
        isBody(vocab.prop('content', 'body')) &&
        vocab.props('content').length == 1 && typeof version.body == 'string' &&
        /^[0-9a-f]{64}$/.test(version.body)
      ) {
        let address = names['content.body'] ?? version.body
        let live = db.query(
          select({
            cols: [lit(1)],
            from: table('blob_text'),
            where: eq(col('sha'), val(String(address))),
          }),
        ).length
        if (!live && opts.kept?.(String(address)) == null) {
          throw new Error(
            `trash names a missing content body on entity ${row.entity}`,
          )
        }
        body.$text = { 'content.body': address, ...names }
      } else {
        let [full] = filled(db, vocab, opts, [{
          ...row,
          body: stringify({ ...body, [VERSIONS]: { content } }),
        }])
        body.content = (JSON.parse(String(full.body)) as Bundle).content as Comp
      }
      changed++
      delete body[VERSIONS]
      if (Object.keys(others).length) {
        Object.assign(body, { [VERSIONS]: others })
      }
      if (write) {
        db.query({
          t: 'update',
          table: TRASH,
          set: { body: val(stringify(body)) },
          where: and(
            eq(col('rowid'), val(Number(row.rowid))),
            eq(col('entity'), val(Number(row.entity))),
          ),
        })
      }
    }
    return changed
  }

let writerSet = (row: Bundle) =>
  new Set(authors(row).map(({ by, via }) => JSON.stringify([by, via])))

export let writersOf =
  (db: Driver, have: Set<string>) => (ids: number[], get: Storage['get']) => {
    let patches: Bundle[] = [], held = 0, atRisk = 0
    if (!have.has('authorship')) return { patches, held, atRisk }
    let eids = db.query(select({
      cols: [col('eid')],
      from: table('entity'),
      where: among(
        col('id'),
        select({
          cols: [col('entity')],
          from: table('authorship'),
          where: oneOf(col('entity'), ids),
        }),
      ),
    })).map((r) => String(r.eid))
    let rows = get(eids, ['authorship', 'created', 'updated'])
    if (rows instanceof Promise) {
      throw new Error('expected a synchronous SQLite reader')
    }
    for (let row of rows) {
      let fields = (row.authorship as { fields?: Fields } | undefined)?.fields
      if (!fields) continue
      let all = Object.entries(fields)
      let kept = all.filter(([key]) => JSON.parse(key)[0] != 'content')
      if (kept.length == all.length) continue
      let authorship = kept.some(([, spans]) => spans.length)
        ? { fields: Object.fromEntries(kept) }
        : null
      let before = writerSet(row),
        after = writerSet({ ...row, authorship: authorship ?? undefined })
      let lost = [...before].filter((key) => !after.has(key)).length
      // Keeping the original spans is safer than assigning an author to fields
      // they did not write or replacing a real writer with a newer stamp.
      if (lost || [...after].some((key) => !before.has(key))) {
        held++
        atRisk += lost
        continue
      }
      patches.push({ entity: { eid: row.entity.eid }, authorship })
    }
    return { patches, held, atRisk }
  }
