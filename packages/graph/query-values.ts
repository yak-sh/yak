import { identified, labeled, reworded } from '@yaks/query'
import { Ambiguous, type PropSchema, Unknown, type Vocab } from '@yaks/vocab'
import type { Bundle } from './bundle.ts'
import { reserved } from './bundle.ts'

type Convert = (query: string, vocab: Vocab) => string
type Value = (value: unknown, vocab: Vocab, convert: Convert) => unknown

let shaped = (schema: PropSchema): Value | undefined => {
  if (schema.format == 'query') {
    return (value, vocab, convert) =>
      typeof value == 'string' ? convert(value, vocab) : value
  }
  let fields = Object.entries(schema.properties ?? {}).flatMap(
    ([name, prop]) => {
      let change = shaped(prop)
      return change ? [[name, change] as const] : []
    },
  )
  let item = schema.items && typeof schema.items == 'object' &&
      !Array.isArray(schema.items)
    ? shaped(schema.items as PropSchema)
    : undefined
  if (!fields.length && !item) return
  return (value, vocab, convert) => {
    if (item && Array.isArray(value)) {
      let out = value.map((v) => item(v, vocab, convert))
      return out.some((v, i) => v !== value[i]) ? out : value
    }
    if (!value || typeof value != 'object') return value
    let row = value as Record<string, unknown>
    let out = row
    for (let [name, change] of fields) {
      let next = change(row[name], vocab, convert)
      if (next === row[name]) continue
      if (out === row) out = { ...row }
      out[name] = next
    }
    return out
  }
}

let plans = new WeakMap<Vocab, Map<string, Value>>()
let plan = (vocab: Vocab) => {
  let kept = plans.get(vocab)
  if (kept) return kept
  let made = new Map<string, Value>()
  for (let comp of vocab.all) {
    let schema = vocab.def(comp)
    let value = schema && shaped(schema)
    if (value) made.set(comp, value)
  }
  plans.set(vocab, made)
  return made
}

// Old rows can contain literal query lines, including ones whose syntax is
// obsolete. Reading one must still let its author see and repair it.
let accepting =
  (convert: Convert, strict = false): Convert => (query, vocab) => {
    try {
      return convert(query, vocab)
    } catch (error) {
      if (strict && error instanceof Ambiguous) throw error
      if (!(error instanceof SyntaxError || error instanceof Unknown)) {
        throw error
      }
      return query
    }
  }
let label = accepting(labeled)

let turn = (vocab: Vocab, convert: Convert, reader = vocab) => {
  let fields = plan(vocab)
  return (rows: Bundle[]): Bundle[] => {
    if (!fields.size) return rows
    // Every hook's batch passes through here, and few rows hold a query, so
    // nothing is copied until one changes.
    let result = rows
    for (let i = 0; i < rows.length; i++) {
      let row = rows[i]
      let out = row
      for (let name in row) {
        let change = fields.get(name)
        if (!change || reserved(name)) continue
        let value = change(row[name], reader, convert) as Bundle[string]
        if (value === row[name]) continue
        if (out === row) out = { ...row }
        out[name] = value
      }
      if (out === row) continue
      if (result === rows) result = rows.slice()
      result[i] = out
    }
    return result
  }
}

export let keepQueries = (vocab: Vocab) =>
  turn(vocab, accepting(identified, true))
export let keepAcceptedQueries = (vocab: Vocab) =>
  turn(vocab, accepting(identified))
export let relabelQueries = (from: Vocab, to: Vocab) =>
  turn(to, accepting((q) => reworded(q, from, to)))

export let labelQueries = (vocab: Vocab, reader = vocab) =>
  turn(vocab, label, reader)

/** Express each query-valued property as the graph reads it back after a write. */
export let canonicalQueries = (vocab: Vocab): (rows: Bundle[]) => Bundle[] => {
  let keep = keepAcceptedQueries(vocab)
  let read = labelQueries(vocab)
  return (rows) => read(keep(rows))
}

export let labelQueryColumn = (
  vocab: Vocab,
  path: string,
  value: unknown,
  from?: Vocab,
) => {
  if (!plan(vocab).size || !path.includes('.')) return value
  let leaf
  try {
    leaf = vocab.aim(path).at(-1)
  } catch {
    // Raw rows can contain derived column names that are not query paths.
    return value
  }
  let schema = leaf && vocab.def(leaf.comp)?.properties?.[leaf.prop]
  let convert = from
    ? accepting((q: string) => reworded(q, from, vocab))
    : label
  return schema ? shaped(schema)?.(value, vocab, convert) ?? value : value
}
