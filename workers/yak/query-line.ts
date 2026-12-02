import {
  bareLine,
  fields,
  kinded,
  limit,
  parse,
  stringify,
  tokens,
  untokens,
} from '@yaks/query'
import { projection } from '@yaks/graph/read'
import { compile, type Extension, lit, Unsupported } from '@yaks/sql'
import { Unknown, type Vocab } from '@yaks/vocab'
import type { Refusal } from '@yaks/api'

// The `.in=` rider: which app a read is scoped to. It is the platform's word,
// not the query grammar's, so it comes off the line before any store sees it —
// a store knows about components, and which of several stores to ask is a
// question only this side of the hop can answer. It is a clause like any
// other, so whitespace ends it as `&` does.
/// scope('.doc .in=recipes') -> { said: 'recipes', line: '.doc' }
/// scope('.in=me/trip&.doc|.task') -> { said: 'me/trip', line: '.doc|.task' }
export let scope = (line: string) => {
  let segs = tokens(bareLine(line))
  let said = segs.find((s) => /^\.in=/.test(s))?.slice(4)
  return { said, line: untokens(segs.filter((s) => !/^\.in=/.test(s))) }
}

// A store answers words from its search index (@yaks/fts) and `.near` from its
// vectors (@yaks/embedding). Checking a line's vocabulary needs neither, only
// that they compile, so the check reaches the same words the store's
// compiler reaches.
let indexed: Extension = {
  name: 'indexed',
  compile: { text: () => lit(true), near: () => lit(true) },
}

/** Check a vocabulary refusal against the current code using no store data.
 * A newly readable query must keep its retry, including projections whose
 * syntax the older compiler refused. */
let compileLine = (line: string, vocab: Vocab) => {
  let query = kinded(vocab, parse(line))
  compile(projection(vocab, query)?.query ?? query, vocab, {
    extend: [indexed],
  })
}

export let readable = (line: string, vocab: Vocab): boolean => {
  try {
    compileLine(line, vocab)
    return true
  } catch (e) {
    if (
      e instanceof Unknown || e instanceof Unsupported ||
      e instanceof SyntaxError
    ) {
      return false
    }
    throw e
  }
}

export let confirmedRefusal = (
  line: string,
  vocab: Vocab,
  old: Partial<Refusal>,
): Unknown | Unsupported | undefined => {
  try {
    compileLine(line, vocab)
  } catch (e) {
    if (e instanceof Unknown && old.error == e.name && old.prop == e.prop) {
      return e
    }
    if (
      e instanceof Unsupported && old.error == e.name &&
      old.feature == e.feature
    ) {
      return e
    }
  }
}

let queryCall = (q: string) => `graph_query ${JSON.stringify({ q })}`

/** Retry the same selection and cursor with a smaller page, or return only
 * entity IDs when the rows themselves are too wide. */
export let pageAdvice = (
  line: string,
  scope?: string,
  fit?: number,
): string => {
  let ast = parse(line)
  let n = ast.clauses.find((c) => c.kind == 'limit')?.n
  let page = Math.max(
    1,
    Math.min(fit ?? Infinity, n == null ? 10 : Math.floor(n / 2)),
  )
  let clauses = ast.clauses.filter((c) => c.kind != 'limit')
  let call = (parts: typeof ast.clauses, after = '') =>
    queryCall(untokens([
      stringify({ kind: 'and', clauses: parts }),
      ...scope ? [`.in=${scope}`] : [],
      ...after ? [after] : [],
    ]))
  let smaller = call([...clauses, limit(page)])
  let compact = call([
    ...clauses.filter((c) => c.kind != 'fields' && c.kind != 'every'),
    fields('entity.eid'),
    limit(page),
  ])
  let next = call([
    ...clauses.filter((c) => c.kind != 'after'),
    limit(page),
  ], '.after=<last entity.eid>')
  if (fit === 0) return `Read fewer fields, for example ${compact}.`
  return `Read a smaller page with ${smaller}. If rows are still too wide, ` +
    `read only their IDs with ${compact}. To continue the smaller page, use ${next} ` +
    'with its last entity.eid as .after.'
}

// The app selector only names the store. Start with a bounded sample of its
// own rows, even when it has no declared components yet.
export let unasked = (said: string): string =>
  `'.in=${said}' chooses the app. Read its first page with ` +
  `${queryCall(`.in=${said}&.limit=5`)}.`
