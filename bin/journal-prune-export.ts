// T-11489. Write only permitted journal after-images. Redaction happens in
// SQLite before a value or a packed-text reference can leave the query.
import {
  among,
  and,
  array,
  as,
  col,
  type Driver,
  eq,
  fn,
  gt,
  iff,
  join,
  le,
  lit,
  not,
  type Row,
  select,
  table,
  val,
} from '@yaks/sql'
import { createInterface } from 'node:readline'
import { stdin } from 'node:process'
import { open } from '@yaks/sqlite/db'
import { gone, recorded } from './journal-prune.ts'
import { meta } from '@yaks/sqlite'
import tools from '../packages/tools/vocab.json' with { type: 'json' }
import session from '../packages/session/vocab.json' with { type: 'json' }

// Historical, unrecognized, and arbitrary payload fields fail closed. In
// particular command arguments are arbitrary objects, and transcript `from`
// is free text. Do not resolve packed text, even for a permitted reference.
let safe: Record<string, Record<string, 'number' | 'ref' | 'state'>> = {
  entry: { session: 'ref', seq: 'number' },
  call: { to: 'ref', source: 'ref', person: 'ref' },
  execution: { by: 'ref', state: 'state' },
  attempt: { by: 'ref', state: 'state' },
}
let states = [
  'running',
  'done',
  'failed',
  'interrupted',
  'inflight',
  'completed',
].map((s) => JSON.stringify(s))

let vocabulary = { ...tools.$defs, ...session.$defs } as Record<
  string,
  { properties?: Record<string, { $id?: string }> }
>
let spellings = (label: string, kind: string) =>
  Object.entries(safe[label] ?? {}).flatMap(([key, type]) => {
    if (type != kind) return []
    let id = vocabulary[label]?.properties?.[key]?.$id?.replace(
      /^urn:uuid:/,
      '',
    )
    return id ? [key, id, `urn:uuid:${id}`] : [key]
  })

let schema = 't11489-redacted-journal-v1'
let changes = ['id', 'tx', 'ordinal', 'entity', 'component', 'operation']
let fields = ['id', 'change', 'ordinal', 'field', 'present']
let cols = (a: string[]) => a.map((k) => col(k))
let history = (a: string[], r: Row) =>
  Object.fromEntries(a.map((k) => [k, r[k]]))

export type Bound = { through: number; tx: number }
export let boundary = (d: Driver): Bound => {
  let last = (name: string) =>
    Number(
      d.query(select({
        cols: [as(fn('max', col('id')), 'id')],
        from: table(name),
      }))[0].id ?? 0,
    )
  return { through: last('journal_change'), tx: last('journal_tx') }
}
let bounded = (
  b: Bound,
) => [le(col('id'), val(b.through)), le(col('tx'), val(b.tx))]
let buckets = () =>
  Object.fromEntries(gone.map((key) => [key, { changes: 0, fields: 0 }]))

let take = (d: Driver, b: Bound, words: Map<string, string>, at: number) =>
  d.query(select({
    cols: cols(changes),
    from: table('journal_change', undefined, false),
    where: and(
      gt(col('id'), val(at)),
      ...bounded(b),
      among(col('component'), array([...words.keys()])),
    ),
    order: [col('id')],
    limit: val(1024),
  }))

let permitted = (label: string, kind: string) =>
  among(col('field'), array(spellings(label, kind)))

let values = (
  d: Driver,
  label: string,
  ids: number[],
) => {
  let v = col('value'), r = col('ref')
  // JSON numbers only, without handing malformed strings to json_type().
  let numeric = iff(
    fn('json_valid', v),
    among(fn('json_type', v), array(['integer', 'real'])),
    lit(false),
  )
  let value = iff(
    permitted(label, 'number'),
    iff(numeric, v, lit(null)),
    iff(
      and(permitted(label, 'state'), among(v, array(states)))!,
      v,
      lit(null),
    ),
  )
  return d.query(select({
    cols: [
      ...cols(fields),
      as(value, 'value'),
      as(
        iff(
          and(permitted(label, 'ref'), eq(fn('typeof', r), lit('integer')))!,
          r,
          lit(null),
        ),
        'ref',
      ),
    ],
    from: table('journal_field'),
    where: among(col('change'), array(ids)),
    order: [col('change'), col('ordinal'), col('id')],
  }))
}

export let stream = async (
  d: Driver,
  write: (line: string) => void | Promise<void>,
): Promise<Bound> => {
  d.query({ t: 'begin' })
  try {
    if (meta(d).get('journal:prune') != null) {
      throw new Error('prune already started; use its original export')
    }
    let bound = boundary(d),
      words = recorded(d),
      counts = buckets()
    await write(
      JSON.stringify({ schema, ...bound, words: Object.fromEntries(words) }) +
        '\n',
    )
    for (let at = 0;;) {
      let rows = take(d, bound, words, at)
      if (!rows.length) break
      let byChange = new Map<number, Row[]>()
      for (let label of gone) {
        let ids = rows.filter((r) => words.get(String(r.component)) == label)
          .map((r) => Number(r.id))
        if (!ids.length) continue
        for (let f of values(d, label, ids)) {
          let id = Number(f.change)
          if (!byChange.has(id)) byChange.set(id, [])
          byChange.get(id)!.push(f)
        }
      }
      let lines = []
      for (let r of rows) {
        let fs = byChange.get(Number(r.id)) ?? []
        let count = counts[words.get(String(r.component))!]
        count.changes++
        count.fields += fs.length
        lines.push(JSON.stringify({ ...history(changes, r), fields: fs }))
      }
      await write(lines.join('\n') + '\n')
      at = Number(rows.at(-1)!.id)
    }
    await write(JSON.stringify({ counts }) + '\n')
    return bound
  } finally {
    d.query({ t: 'rollback' })
  }
}

export let inventory = (d: Driver, b: Bound) => {
  let words = recorded(d), counts = buckets()
  let tally = (pred: ReturnType<typeof among>) =>
    d.query(select({
      cols: [col('component'), as(fn('count', lit('*')), 'changes')],
      from: table('journal_change'),
      where: and(...bounded(b), pred),
      group: [col('component')],
      order: [col('component')],
    }))
  let target = among(col('component'), array([...words.keys()]))
  for (let row of tally(target)) {
    counts[words.get(String(row.component))!].changes += Number(row.changes)
  }
  let fieldCount = (predicate: ReturnType<typeof among>) =>
    Number(
      d.query(select({
        cols: [as(fn('count', lit('*')), 'n')],
        from: table('journal_change'),
        joins: [
          join(
            table('journal_field'),
            eq(col('change'), col('id', 'journal_change')),
          ),
        ],
        where: and(
          le(col('id', 'journal_change'), val(b.through)),
          le(col('tx'), val(b.tx)),
          predicate,
        ),
      }))[0].n,
    )
  for (let [key, item] of Object.entries(counts)) {
    if (item.changes) {
      item.fields = fieldCount(among(
        col('component'),
        array(
          [...words].filter(([, label]) => label == key).map(([name]) => name),
        ),
      ))
    }
  }
  let tx = Number(
    d.query(select({
      cols: [as(fn('count', lit('*')), 'n')],
      from: table('journal_tx'),
      where: le(col('id'), val(b.tx)),
    }))[0].n,
  )
  return {
    counts,
    kept: tally(not(target)),
    keptFields: fieldCount(not(target)),
    tx,
  }
}

// Read the complete decompressed stream. Counts and bounds only go to stdout.
export let verify = async (lines: AsyncIterable<string>) => {
  let bound: Bound | undefined,
    words: Record<string, string> = {},
    counts = buckets()
  let last = 0, ended = false, n = 0
  let id = (v: unknown) =>
    typeof v == 'number' && Number.isSafeInteger(v) && v > 0
  let ordinal = (v: unknown) => v === 0 || id(v)
  let keys = (r: Row, k: string[]) =>
    Object.keys(r).sort().join(',') == [...k].sort().join(',')
  let require = (valid: unknown) => {
    if (!valid) throw new Error(`invalid redacted archive at line ${n}`)
  }
  for await (let line of lines) {
    n++
    let r: Row
    try {
      r = JSON.parse(line)
    } catch {
      throw new Error(`invalid JSON at line ${n}`)
    }
    require(r && typeof r == 'object' && !ended)
    if (!bound) {
      require(
        keys(r, ['schema', 'through', 'tx', 'words']) && r.schema == schema &&
          id(r.through) && id(r.tx),
      )
      bound = { through: Number(r.through), tx: Number(r.tx) }
      words = r.words as Record<string, string>
      require(
        words && Object.values(words).every((s) => gone.includes(s)) &&
          gone.every((s) => Object.values(words).includes(s)),
      )
      continue
    }
    if (Object.hasOwn(r, 'counts')) {
      require(
        keys(r, ['counts']) &&
          JSON.stringify(r.counts) == JSON.stringify(counts),
      )
      ended = true
      continue
    }
    let word = String(r.component),
      label = Object.hasOwn(words, word) ? words[word] : ''
    require(
      keys(r, [...changes, 'fields']) && label && id(r.id) &&
        Number(r.id) > last && Number(r.id) <= bound.through && id(r.tx) &&
        Number(r.tx) <= bound.tx && id(r.entity) && ordinal(r.ordinal) &&
        ['upsert', 'remove'].includes(String(r.operation)) &&
        Array.isArray(r.fields),
    )
    last = Number(r.id)
    let prev = -1
    for (let f of r.fields as Row[]) {
      require(
        f && keys(f, [...fields, 'value', 'ref']) && f.change === r.id &&
          id(f.id) && ordinal(f.ordinal) && Number(f.ordinal) > prev &&
          typeof f.field == 'string' && [0, 1].includes(Number(f.present)),
      )
      prev = Number(f.ordinal)
      let key = String(f.field)
      require(
        f.ref === null || (spellings(label, 'ref').includes(key) && id(f.ref)),
      )
      if (f.value !== null) {
        require(
          typeof f.value == 'string' && (
            (spellings(label, 'state').includes(key) &&
              states.includes(String(f.value))) ||
            (spellings(label, 'number').includes(key) &&
              /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(
                String(f.value),
              ))
          ),
        )
      }
    }
    counts[label].changes++
    counts[label].fields += (r.fields as Row[]).length
  }
  require(bound && ended)
  return { ...bound!, counts }
}

if (import.meta.main && Deno.args[0] == 'verify') {
  console.log(
    JSON.stringify(
      await verify(createInterface({ input: stdin, crlfDelay: Infinity })),
    ),
  )
} else if (import.meta.main) {
  let [mode, path, a, t] = Deno.args
  if (!path || !['export', 'inventory'].includes(mode)) {
    throw new Error(
      'usage: journal-prune-export.ts export <db> | inventory <db> <change id> <tx id>',
    )
  }
  let d = open(path, { readOnly: true })
  try {
    if (mode == 'export') {
      let enc = new TextEncoder()
      await stream(d, async (text) => {
        let bytes = enc.encode(text)
        for (let i = 0; i < bytes.length;) {
          i += await Deno.stdout.write(bytes.subarray(i))
        }
      })
    } else {
      let through = Number(a), tx = Number(t)
      if (![through, tx].every((n) => Number.isSafeInteger(n) && n > 0)) {
        throw new Error('invalid export boundary')
      }
      d.query({ t: 'begin' })
      console.log(JSON.stringify(inventory(d, { through, tx })))
      d.query({ t: 'rollback' })
    }
  } finally {
    d.close()
  }
}
