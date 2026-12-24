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
  type Derived,
  type DerivedProp,
  desc,
  type Driver,
  each,
  eq,
  exists,
  type Expr,
  field,
  fn,
  from,
  gt,
  iff,
  type Insert,
  isNull,
  lit,
  lt,
  not,
  or,
  type Row,
  type Select,
  select,
  type Stmt,
  sub,
  table,
  val,
} from '@yaks/sql'
import { unlist } from '@yaks/blob/packed'
import { after, each as fold } from '@yaks/fp'
import type { Bundle, Comp } from '@yaks/graph'
import { sha256 } from '@yaks/graph/sha256'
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

// Beside a saved row's components: the address of each text left out of it,
// by path, `{"content.body": "<sha>"}`.
let TEXT = '$text'
// A text this short takes no more room than its address, so it stays in place.
let SHORT = 64

type Address = string | number
type Texts = Map<string, Map<Address, string>>

// The addresses a saved row names, by path.
let named = (b: Bundle): [path: string, address: Address][] =>
  Object.entries((b[TEXT] ?? {}) as Record<string, Address>)

type Pooled = {
  path: string
  comp: string
  prop: string
  text: NonNullable<DerivedProp['text']>
}

let split = (path: string): [comp: string, prop: string] => {
  let dot = path.lastIndexOf('.')
  return [path.slice(0, dot), path.slice(dot + 1)]
}

/** The stored properties whose column keeps an address and whose text is read
 * through it: what a `Derived` entry's `text` says. */
export let pooled = (vocab: Vocab, derived: Derived = {}): Pooled[] =>
  Object.entries(derived).flatMap(([path, { text }]) => {
    let [comp, prop] = split(path)
    let held = vocab.prop(comp, prop)
    return text && held && !held.computed ? [{ path, comp, prop, text }] : []
  })

/** The text a saved row holds at a pooled property, where an address is
 * shorter. */
export let longText = (
  b: Bundle,
  { comp, prop }: Pick<Pooled, 'comp' | 'prop'>,
): string | undefined => {
  let value = (b[comp] as Comp | undefined)?.[prop]
  return typeof value == 'string' && value.length > SHORT ? value : undefined
}

// A saved row with one text left out and its address kept, where the entity's
// own column names exactly that text. The column is read as the transaction
// has left it, so a row whose text it no longer names keeps the text. Merged
// as a JSON merge patch, in which null takes a key away.
let addressed = (body: Expr, { path, comp, prop, text }: Pooled): Expr => {
  let address = sub(select({
    cols: [col(field(prop), '__c')],
    from: table(comp, '__c'),
    where: eq(col('entity', '__c'), col('id', 'e')),
  }))
  let object = (key: string, value: Expr) => fn('json_object', val(key), value)
  let saved = fn(
    'json_extract',
    col('value', '__trash'),
    val(`$.${JSON.stringify(comp)}.${JSON.stringify(prop)}`),
  )
  return fn(
    'json_patch',
    body,
    iff(
      eq(text(address), saved),
      fn(
        'json_object',
        val(comp),
        object(prop, lit(null)),
        val(TEXT),
        object(path, address),
      ),
      lit('{}'),
    ),
  )
}

/** Save each row once per destructive transaction: a fuller copy of one it
 * already saved replaces that. A text the store keeps under an address
 * (`pool`) is saved as that address. */
export let retainSql = (
  id: string,
  at: string,
  bundles: Bundle[],
  pool: Pooled[] = [],
): Insert[] =>
  !bundles.length ? [] : [{
    t: 'insert',
    or: 'replace',
    into: TRASH,
    cols: ['batch', 'entity', 'at', 'body'],
    q: select({
      cols: [
        val(id),
        col('id', 'e'),
        val(at),
        pool.filter((p) => bundles.some((b) => longText(b, p)))
          .reduce(addressed, col('value', '__trash')),
      ],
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

type Ask = (s: Stmt) => Row[] | Promise<Row[]>

// What an archive outside the database holds under an address (@yaks/sql
// `kept`). It is content-addressed, so any property's read answers for all.
let archived = (
  derived: Derived | undefined,
  address: Address,
): string | undefined =>
  Object.values(derived ?? {}).find((d) => d.kept)?.kept?.(String(address))

/** The key of a saved row whose whole body went to the archive, naming it
 * there by its address: `{"$kept": "<sha>"}`. */
export let KEPT = '$kept'

/** A saved row's body as it was written, read back from the archive where it
 * went there. One the archive does not hold fails the read. */
export let savedBody = (
  derived: Derived | undefined,
  body: string,
): Bundle => {
  let saved = JSON.parse(body)
  if (typeof saved[KEPT] != 'string') return saved
  let text = archived(derived, saved[KEPT])
  if (text == null) {
    throw new Error(`trash names a row not in the archive: ${saved[KEPT]}`)
  }
  return JSON.parse(text)
}

// Every text these saved rows name by address, by path and then address. A
// property the vocabulary has retired is read through another pooled one, and
// trusted only where the text hashes to its address. A text nothing answers
// fails the read: a row restored without it would lose it.
let textsOf = (
  vocab: Vocab,
  derived: Derived | undefined,
  saved: Bundle[],
  ask: Ask,
): Texts | Promise<Texts> => {
  let wanted = new Map<string, Set<Address>>()
  for (let row of saved) {
    for (let [path, address] of named(row)) {
      wanted.set(path, (wanted.get(path) ?? new Set()).add(address))
    }
  }
  let found: Texts = new Map()
  if (!wanted.size) return found
  let pool = pooled(vocab, derived)
  return after(
    fold([...wanted], found, (found, [path, addresses]) => {
      let own = pool.find((p) => p.path == path)
      let read = own ?? pool[0]
      let texts = new Map<Address, string>()
      found.set(path, texts)
      if (!read) return found
      let address = col('value', '__a')
      return after(
        ask(select({
          cols: [as(address, 'address'), as(read.text(address), 'text')],
          from: from(each([...addresses]), '__a'),
        })),
        (rows) => {
          for (let r of rows) {
            if (r.text == null) continue
            let text = String(r.text)
            if (own || sha256(text) == r.address) {
              texts.set(r.address as Address, text)
            }
          }
          for (let a of addresses) {
            if (texts.has(a)) continue
            let text = archived(derived, a)
            if (text != null) texts.set(a, text)
          }
          return found
        },
      )
    }),
    (found) => {
      let missing = [...wanted].flatMap(([path, addresses]) =>
        [...addresses].filter((a) => !found.get(path)!.has(a))
          .map((a) => `${path} ${a}`)
      )
      if (missing.length) {
        throw new Error(`trash names texts not in this store: ${missing}`)
      }
      return found
    },
  )
}

/** Decode retained transactions, preserving binary properties and reading
 * each text kept by address through `ask`. */
export let trashRows = (
  vocab: Vocab,
  derived: Derived | undefined,
  rows: Row[],
  ask: Ask,
): Trash[] | Promise<Trash[]> => {
  let saved = rows.map((row) => savedBody(derived, String(row.body)))
  return after(textsOf(vocab, derived, saved, ask), (texts) => {
    let found = new Map<string, Trash>()
    rows.forEach((row, i) => {
      let id = String(row.batch)
      let entry = found.get(id) ?? { id, at: String(row.at), bundles: [] }
      let bundle = { ...saved[i] }
      delete bundle[TEXT]
      for (let [path, address] of named(saved[i])) {
        let [comp, prop] = split(path)
        bundle[comp] = {
          ...bundle[comp] as Comp,
          [prop]: texts.get(path)!.get(address)!,
        }
      }
      entry.bundles.push(decode(vocab, bundle))
      found.set(id, entry)
    })
    return [...found.values()]
  })
}

/** Retained transactions touching an identity, newest first. */
export let trashed = (
  driver: Driver,
  vocab: Vocab,
  derived: Derived | undefined,
  eids?: string[],
  page?: TrashPage,
): Trash[] =>
  eids?.length === 0
    ? []
    // A driver answers at once, so its rows do too.
    : trashRows(
      vocab,
      derived,
      driver.query(trashSql(eids, page)),
      (s) => driver.query(s),
    ) as Trash[]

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

/** Purge saved rows, and let go of each body the archive holds for one that no
 * other saved row names. A body names its entity, so only that entity's other
 * rows can. Runs in the caller's transaction. */
export let purgeSaved = (driver: Driver, id: string | string[]): void => {
  let gone = purgeTrashSql(id)
  let key = fn('json_extract', col('body'), val(`$.${KEPT}`))
  let keys = (where: Expr) =>
    driver.query(select({
      cols: [col('entity'), as(key, 'key')],
      from: table(TRASH),
      where: and(where, not(isNull(key))),
    }))
  let had = keys(gone.where!)
  driver.query(gone)
  if (!had.length) return
  let left = new Set(
    keys(among(col('entity'), array(had.map((r) => Number(r.entity)))))
      .map((r) => r.key),
  )
  unlist(
    driver,
    had.filter((r) => !left.has(r.key)).map((r) => String(r.key)),
  )
}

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
