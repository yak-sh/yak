// Recoverable before-images are separate from optional edit history. The
// foreign key keeps a trashed identity out of background orphan collection.
import {
  among,
  and,
  array,
  as,
  col,
  cross,
  type Delete,
  desc,
  type Driver,
  each,
  eq,
  exists,
  fn,
  from,
  gt,
  type Insert,
  lit,
  lt,
  or,
  type Row,
  type Select,
  select,
  sub,
  table,
  val,
} from '@yaks/sql'
import type { Bundle } from '@yaks/graph'
import { type Trash, trashLimit, type TrashPage } from '@yaks/graph/trash'
import type { Vocab } from '@yaks/vocab'
import { decode, stringify } from '@yaks/vocab/wire'

export let TRASH = '_yaks_trash'

type RetainedBody = { id: number; body: string }

/** Walk before-images in bounded pages for an in-place security rewrite. */
export let retainedBodies = (
  driver: Driver,
  after: number,
  limit: number,
): RetainedBody[] =>
  driver.query(select({
    cols: [as(col('rowid'), 'id'), col('body')],
    from: table(TRASH),
    where: gt(col('rowid'), val(after)),
    order: [col('rowid')],
    limit: val(limit),
  })).map((r) => ({ id: Number(r.id), body: String(r.body) }))

/** A replacement keeps the identity, batch and date of the before-image. */
export let rewriteRetained = (
  driver: Driver,
  was: RetainedBody,
  body: string,
): void =>
  void driver.query({
    t: 'update',
    table: TRASH,
    set: { body: val(body) },
    where: and(eq(col('rowid'), val(was.id)), eq(col('body'), val(was.body))),
  })

/** Save each row once per destructive transaction. */
export let retainSql = (id: string, at: string, bundles: Bundle[]): Insert[] =>
  !bundles.length ? [] : [{
    t: 'insert',
    or: 'ignore',
    into: TRASH,
    cols: ['batch', 'entity', 'at', 'body'],
    q: select({
      cols: [val(id), col('id', 'e'), val(at), col('value', '__trash')],
      // SQLite estimates json_each at a fixed cardinality, so a plain join
      // may scan every entity and probe the list; CROSS JOIN keeps the list
      // outside, one eid lookup per saved row.
      from: from(each(bundles.map((b) => stringify(b))), '__trash'),
      joins: [cross(table('entity', 'e'))],
      where: eq(
        col('eid', 'e'),
        fn('json_extract', col('value', '__trash'), val('$.entity.eid')),
      ),
    }),
  }]

/** Select every snapshot in a retained transaction touching these identities. */
export let trashSql = (eids?: string[], page: TrashPage = {}): Select => {
  let before = page.before ? val(page.before.at) : page.after
    ? sub(
      select({
        cols: [col('at')],
        from: table(TRASH),
        where: eq(col('batch'), val(page.after)),
        limit: val(1),
      }),
    )
    : undefined
  let batches = select({
    cols: [col('batch')],
    from: table(TRASH),
    distinct: true,
    order: [desc(col('at')), desc(col('batch'))],
    limit: val(trashLimit(page)),
    where: and(
      ...eids
        ? [
          among(
            col('entity'),
            select({
              cols: [col('id')],
              from: table('entity'),
              where: among(col('eid'), array(eids)),
            }),
          ),
        ]
        : [],
      ...page.id ? [eq(col('batch'), val(page.id))] : [],
      ...before
        ? [
          or(
            lt(col('at'), before),
            and(
              eq(col('at'), before),
              lt(col('batch'), val(page.before?.id ?? page.after!)),
            ),
          ),
        ]
        : [],
    ),
  })
  return select({
    cols: [col('batch'), col('at'), col('body')],
    from: table(TRASH),
    where: among(col('batch'), batches),
    order: [desc(col('at')), desc(col('batch'))],
  })
}

/** Decode retained transactions, preserving binary properties. */
export let trashRows = (vocab: Vocab, rows: Row[]): Trash[] => {
  let found = new Map<string, Trash>()
  for (let row of rows) {
    let id = String(row.batch)
    let entry = found.get(id) ?? { id, at: String(row.at), bundles: [] }
    entry.bundles.push(decode(vocab, JSON.parse(String(row.body))))
    found.set(id, entry)
  }
  return [...found.values()]
}

/** Retained transactions touching an identity, newest first. */
export let trashed = (
  driver: Driver,
  vocab: Vocab,
  eids?: string[],
  page?: TrashPage,
): Trash[] =>
  eids?.length === 0 ? [] : trashRows(vocab, driver.query(trashSql(eids, page)))

/** Erase one retained transaction, called only for a deliberate trash purge. */
export let purgeTrashSql = (id: string | string[]): Delete => ({
  t: 'delete',
  from: TRASH,
  where: typeof id == 'string' ? eq(col('batch'), val(id)) : among(
    col('entity'),
    select({
      cols: [col('id')],
      from: table('entity'),
      where: among(col('eid'), array(id)),
    }),
  ),
})

/** Cleanup candidates still held by retained before-images. */
export let trashTargetsSql = (eids: string[]): Select =>
  select({
    cols: [col('eid')],
    from: table('entity'),
    where: and(
      among(col('eid'), array(eids)),
      exists(select({
        cols: [lit(1)],
        from: table(TRASH),
        where: eq(col('entity'), col('id', 'entity')),
      })),
    ),
  })
