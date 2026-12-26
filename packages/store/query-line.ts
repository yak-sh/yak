import {
  after,
  bareLine,
  batch,
  fields,
  kinded,
  limit,
  map,
  parse,
  stringify,
  tokens,
  untokens,
} from '@yaks/query'
import { projection } from '@yaks/graph/read'
import { compile, type Extension, lit, Unsupported } from '@yaks/sql'
import { Unknown, type Vocab } from '@yaks/vocab'
import {
  CallError,
  commandRef,
  type RefusalText,
  refusalWords,
} from '@yaks/tools/errors'
import { refuse } from '@yaks/tools/arguments'
import type { Bundle } from '@yaks/graph'
import type { Refusal } from '@yaks/api'
import { type Cut, overBudget } from '@yaks/query/paged'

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
    .replace(/;+$/, '')
  return { said, line: untokens(segs.filter((s) => !/^\.in=/.test(s))) }
}

// An app named with its space, `jeff/hollow-dice`, reads as the two it names:
// the address an `app` argument may carry, from a top-level call or a nested
// read (@yaks/operator/operator-graph-tools's `named()` writes the `.in=` clause from it). Undefined
// where `app` is not such an address. A space named twice and differently is
// the caller's own contradiction, so it is refused.
export let addressOf = (
  space: unknown,
  app: unknown,
): { space: string; app: string } | undefined => {
  let at = typeof app == 'string' ? app.split('/') : []
  if (at.length != 2 || !at[0] || !at[1]) return undefined
  if (space != null && space != at[0]) {
    throw refuse(
      'arguments',
      `app ${app} names space ${at[0]}, and space names ${space}`,
    )
  }
  return { space: at[0], app: at[1] }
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
  for (let one of batch(line)) {
    let query = kinded(vocab, one)
    compile(projection(vocab, query)?.query ?? query, vocab, {
      extend: [indexed],
    })
  }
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

let queryCall = (q: string) => commandRef('graph_query', { q })

/** Recover the first page of an oversized tool read without changing its
 * selection. If a single row is too wide, return IDs for the same query.
 * `note` says so in words and `page` as data, for a reader that goes on by
 * itself (@yaks/query/paged `everyPage`). */
export let firstQueryPage = async (
  requested: string,
  read: (line: string) => Promise<Bundle[]>,
) => {
  try {
    return { rows: await read(requested) }
  } catch (error) {
    if (!overBudget(error)) throw error
    let { said, line } = scope(requested)
    let ast = parse(line)
    let budget = error as Error & { limit?: number }
    let compact = budget.limit == 0
    let asked = ast.clauses.find((c) => c.kind == 'limit')?.n
    let size = asked ?? 256
    let nested = false
    map(ast, (clause) => {
      if (clause.kind == 'limit' && !ast.clauses.includes(clause)) nested = true
      return clause
    })
    if (nested) throw error
    let selection = ast.clauses.filter((c) => c.kind != 'limit')
    let query = (n: number, ids: boolean, cursor?: string) => {
      let clauses = selection.filter((c) =>
        !(ids && (c.kind == 'fields' || c.kind == 'every')) &&
        !(cursor && c.kind == 'after')
      )
      return untokens([
        stringify({
          ...ast,
          clauses: [
            ...clauses,
            ...ids ? [fields('entity.eid')] : [],
            limit(n),
            ...cursor ? [after(cursor)] : [],
          ],
        }),
        ...said ? [`.in=${said}`] : [],
      ])
    }
    for (;;) {
      size = Math.max(
        1,
        Math.min(Math.floor(size / 2), budget.limit || Infinity),
      )
      try {
        let rows = await read(query(size, compact))
        let last = rows.at(-1)?.entity.eid
        let next = last && rows.length == size
          ? ` Continue with ${queryCall(query(size, compact, last)).text}.`
          : ''
        return {
          rows,
          page: {
            ...next ? { after: last } : {},
            ...next && asked != null ? { left: asked - rows.length } : {},
            ...compact ? { ids: true } : {},
          } as Cut,
          note:
            `Returned the first ${rows.length} rows within the Store read budget.` +
            (compact ? ' This page contains only entity IDs.' : '') +
            next + ' Use .fields=component.property to request fewer fields.',
        }
      } catch (retry) {
        if (!overBudget(retry)) throw retry
        if (compact && size == 1) {
          throw new CallError(
            'Refused',
            budget.message,
            refusalWords(
              'Read fewer fields, for example ',
              queryCall(query(1, true)),
              '.',
            ),
          )
        }
        if (size == 1) compact = true
        else if (
          retry instanceof Error && 'limit' in retry && retry.limit == 0
        ) compact = true
      }
    }
  }
}

// The app selector only names the store. Start with a bounded sample of its
// own rows, even when it has no declared components yet.
export let unasked = (said: string): RefusalText =>
  refusalWords(
    `'.in=${said}' chooses the app. Read its first page with `,
    queryCall(`.in=${said}&.limit=5`),
    '.',
  )
