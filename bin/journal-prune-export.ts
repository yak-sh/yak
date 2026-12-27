// T-11489. Export the journal history the prune deletes, without command
// output (T-11507). Every change and field row is kept. A field's value and
// reference are kept as recorded, packed-text addresses included, unless it
// holds command output or nobody has said what it holds. Those are left out in
// SQLite, marked `omitted`, and counted by name in the archive's last line.
// A credential inside a kept value is replaced (./journal-prune-redact.ts) and
// counted there by field and kind.
import {
  among,
  and,
  array,
  as,
  col,
  type Driver,
  eq,
  type Expr,
  fn,
  gt,
  iff,
  join,
  le,
  lit,
  not,
  or,
  type Row,
  select,
  table,
  val,
} from '@yaks/sql'
import { open } from '@yaks/sqlite/db'
import { gone, recorded } from './journal-prune.ts'
import { type Kinds, redact } from './journal-prune-redact.ts'
import { meta } from '@yaks/sqlite'
import tools from '../packages/tools/vocab.json' with { type: 'json' }
import runtime from '../packages/harness/runtime/vocab.json' with {
  type: 'json',
}
import session from '../packages/session/vocab.json' with { type: 'json' }

// What each component has declared in any version of its vocabulary, by whether
// it holds command output. A field in neither list is unknown.
let kept: Record<string, string[]> = {
  entry: ['session', 'seq', 'from', 'item', 'mode', 'name'],
  // No committed vocabulary declares `key`. In a sample of older rows it held
  // provider ids (`toolu_…`, `call_…`, `msg_…`), 56 characters at most.
  call: ['to', 'name', 'id', 'key', 'args', 'source', 'actor', 'person'],
  result: ['call', 'ms', 'waited', 'locked', 'late'],
  output: ['source', 'id', 'key', 'phase'],
  execution: ['by', 'state'],
  // @yaks/trial declared an attempt too: a writer's work and words.
  attempt: [
    'by',
    'state',
    'at',
    'case',
    'model',
    'ms',
    'output',
    'persona',
    'reply',
    'round',
    'run',
    'variant',
  ],
}
let output: Record<string, string[]> = {
  result: ['value'],
  output: ['value', 'images'],
}

type Words = Record<string, { properties?: Record<string, { $id?: string }> }>
let vocabularies = [tools.$defs, session.$defs, runtime.$defs] as Words[]
// A row names a field by its label or its identity.
let spellings = (label: string, keys: string[] = []): [string, string][] =>
  keys.flatMap((key) => [
    [key, key] as [string, string],
    ...vocabularies.flatMap((v): [string, string][] => {
      let id = v[label]?.properties?.[key]?.$id?.replace(/^urn:uuid:/, '')
      return id ? [[id, key], [`urn:uuid:${id}`, key]] : []
    }),
  ])
let keeps = Object.fromEntries(
  gone.map((label) => [label, new Map(spellings(label, kept[label]))]),
)
let outputs = Object.fromEntries(
  gone.map((label) => [label, new Map(spellings(label, output[label]))]),
)

/** Why a field's value is left out, or null where it is kept. */
let omits = (label: string, field: string): 'output' | 'unknown' | null =>
  keeps[label].has(field)
    ? null
    : outputs[label].has(field)
    ? 'output'
    : 'unknown'
let nameOf = (label: string, field: string) =>
  `${label}.${keeps[label].get(field) ?? outputs[label].get(field) ?? field}`

// Each field by name: how many rows, why its value was left out, and the
// longest value where it is unknown.
type Named = Record<
  string,
  { count: number; omitted: string | null; longest?: number }
>
let tallied = (named: Named, label: string, f: Row) => {
  let omitted = omits(label, String(f.field))
  let at = named[nameOf(label, String(f.field))] ??= {
    count: 0,
    omitted,
    ...omitted == 'unknown' && { longest: 0 },
  }
  at.count++
  if (at.longest != null) at.longest = Math.max(at.longest, Number(f.length))
}

type Redacted = Record<string, Kinds>
let redacted = (all: Redacted, name: string, value: string) => {
  let out = redact(value)
  for (let [kind, n] of Object.entries(out.kinds)) {
    let at = all[name] ??= {}
    at[kind] = (at[kind] ?? 0) + n
  }
  return out.value
}

let schema = 't11489-journal-without-output-v3'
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

let values = (d: Driver, label: string, ids: number[]): Row[] => {
  let named = (m: Map<string, string>) =>
    among(col('field'), array([...m.keys()]))
  let only = (e: Expr) => iff(named(keeps[label]), e, lit(null))
  let known = or(named(keeps[label]), named(outputs[label]))
  return d.query(select({
    cols: [
      ...cols(fields),
      as(only(col('value')), 'value'),
      as(only(col('ref')), 'ref'),
      as(
        iff(known, lit(null), fn('ifnull', fn('length', col('value')), lit(0))),
        'length',
      ),
    ],
    from: table('journal_field'),
    where: among(col('change'), array(ids)),
    order: [col('change'), col('ordinal'), col('id')],
  })).map((f) => ({ ...f, omitted: omits(label, String(f.field)) }))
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
      counts = buckets(),
      named: Named = {},
      taken: Redacted = {}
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
        let label = words.get(String(r.component))!
        for (let f of fs) {
          tallied(named, label, f)
          if (typeof f.value == 'string') {
            f.value = redacted(taken, nameOf(label, String(f.field)), f.value)
          }
        }
        lines.push(JSON.stringify({ ...history(changes, r), fields: fs }))
      }
      await write(lines.join('\n') + '\n')
      at = Number(rows.at(-1)!.id)
    }
    await write(JSON.stringify({ counts, named, redacted: taken }) + '\n')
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

/** Lines of a byte stream, split at LF alone: JSON leaves U+2028 and U+2029
 * bare inside a string, and node's readline splits there. */
export let lf = async function* (bytes: ReadableStream<Uint8Array>) {
  let decoder = new TextDecoder('utf-8', { fatal: true }), rest = ''
  for await (let chunk of bytes) {
    let parts = (rest + decoder.decode(chunk, { stream: true })).split('\n')
    rest = parts.pop()!
    yield* parts
  }
  rest += decoder.decode()
  if (rest) yield rest
}

// Read the complete decompressed stream. Only names, counts and bounds go to
// stdout: what the export replaced (`redacted`), and any credential it missed
// (`credentials`), which is empty in an archive fit to upload.
export let verify = async (lines: AsyncIterable<string>) => {
  let bound: Bound | undefined,
    words: Record<string, string> = {},
    counts = buckets(),
    named: Named = {},
    taken: Redacted = {},
    credentials: Redacted = {}
  let last = 0, ended = false, n = 0
  let id = (v: unknown) =>
    typeof v == 'number' && Number.isSafeInteger(v) && v > 0
  let ordinal = (v: unknown) => v === 0 || id(v)
  let keys = (r: Row, k: string[]) =>
    Object.keys(r).sort().join(',') == [...k].sort().join(',')
  let require = (valid: unknown) => {
    if (!valid) throw new Error(`invalid archive at line ${n}`)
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
        keys(r, ['counts', 'named', 'redacted']) &&
          JSON.stringify(r.counts) == JSON.stringify(counts) &&
          JSON.stringify(r.named) == JSON.stringify(named),
      )
      taken = r.redacted as Redacted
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
        f && keys(f, [...fields, 'value', 'ref', 'length', 'omitted']) &&
          f.change === r.id &&
          id(f.id) && ordinal(f.ordinal) && Number(f.ordinal) > prev &&
          typeof f.field == 'string' && [0, 1].includes(Number(f.present)),
      )
      prev = Number(f.ordinal)
      let key = String(f.field), omitted = omits(label, key)
      require(
        f.omitted === omitted &&
          (omitted == 'unknown'
            ? Number.isSafeInteger(f.length) && Number(f.length) >= 0
            : f.length === null),
      )
      require(
        omitted
          ? f.value === null && f.ref === null
          : (f.value === null || typeof f.value == 'string') &&
            (f.ref === null || id(f.ref)),
      )
      if (typeof f.value == 'string') {
        redacted(credentials, nameOf(label, key), f.value)
      }
      tallied(named, label, f)
    }
    counts[label].changes++
    counts[label].fields += (r.fields as Row[]).length
  }
  require(bound && ended)
  return { ...bound!, counts, named, redacted: taken, credentials }
}

if (import.meta.main && Deno.args[0] == 'verify') {
  console.log(JSON.stringify(await verify(lf(Deno.stdin.readable))))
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
