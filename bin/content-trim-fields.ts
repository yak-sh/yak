// Keep the journal's only copy of a value, and earlier output that expiry
// still locates through repeat writes in the same transaction.
import {
  among,
  and,
  array,
  as,
  col,
  type Driver,
  eq,
  exists,
  type Expr,
  fn,
  iff,
  isNull,
  left,
  lit,
  or,
  select,
  sub,
  table,
  val,
} from '@yaks/sql'

let c = (name: string) => col(name, 'c')
let f = (name: string) => col(name, 'f')
let version = (prop: string, value: Expr) =>
  exists(select({
    cols: [lit(1)],
    from: table('content$versions', 'v'),
    where: and(
      eq(col('entity', 'v'), c('entity')),
      eq(col('$branch', 'v'), lit(0)),
      eq(col(prop, 'v'), value),
    ),
  }))
let address = sub(select({
  cols: [col('eid', 'r')],
  from: table('entity', 'r'),
  where: eq(col('id', 'r'), f('ref')),
}))
let known = (prop: string) =>
  iff(
    isNull(f('ref')),
    iff(
      eq(fn('json_valid', f('value')), lit(1)),
      and(
        eq(fn('json_type', f('value')), lit('text')),
        version(prop, fn('json_extract', f('value'), lit('$'))),
      ),
      lit(0),
    ),
    and(isNull(f('value')), version(prop, address)),
  )

export type MissingField = {
  id: number
  tx: number
  prop: string
  entity: number
}

export let fieldsOf = (db: Driver, have: Set<string>) => {
  let cols = new Set(
    db.query({ t: 'pragma', name: 'table_info', arg: 'content$versions' })
      .map((r) => String(r.name)),
  )
  let prop = fn('coalesce', col('label', 'w'), f('field'))
  // Compare the stored representation: legacy refs are addresses, and
  // inline values are JSON strings. Ambiguous or unmatched values stay.
  let kept = as(
    and(isNull(f('ref')), or(isNull(f('value')), eq(f('value'), lit('null')))),
    'nullable',
  )
  let matches = as(
    or(
      ...['body', 'source'].filter((p) => cols.has(p)).map((p) =>
        and(eq(prop, val(p)), known(p))
      ),
    ),
    'held',
  )
  return (txs: number[]) => {
    let rows = !txs.length || !have.has('journal_field')
      ? []
      : db.query(select({
        cols: [
          c('tx'),
          c('entity'),
          f('id'),
          f('change'),
          as(prop, 'prop'),
          kept,
          matches,
        ],
        from: table('journal_change', 'c', 'journal_change_tx'),
        joins: [
          {
            how: 'cross',
            src: table('journal_field', 'f', 'journal_field_change'),
            on: eq(f('change'), c('id')),
          },
          left(
            table('journal_word', 'w'),
            eq(col('recorded', 'w'), f('field')),
          ),
        ],
        where: among(c('tx'), array(txs)),
        limit: lit(5001),
      }))
    if (rows.length > 5000) {
      throw new Error('too many journal fields in one window')
    }
    let seen = new Set<string>(), recorded = new Set<number>()
    let missing: MissingField[] = []
    for (let r of rows) {
      let tx = Number(r.tx), prop = String(r.prop)
      let key = JSON.stringify([tx, r.entity, prop])
      if (seen.has(key) || prop != 'body' && prop != 'source') recorded.add(tx)
      else seen.add(key)
      if ((prop == 'body' || prop == 'source') && !r.held && !r.nullable) {
        recorded.add(tx)
        missing.push({ id: Number(r.id), tx, prop, entity: Number(r.entity) })
      }
    }
    return { recorded, missing, rows }
  }
}
