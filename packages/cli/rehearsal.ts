// A command run while a heap snapshot is built (./freeze.ts), so the snapshot
// holds the code and state a command makes on its first run. The builder can
// hold no native database, so the command is run once before, over an empty
// graph, with its engine's answers kept (`recorded`), and again while building
// with those answers given back (`replayed`).

import type { Engine, Handle } from '@yaks/sql/engine'
import type { Param, Row } from '@yaks/sql'

/** What each statement answered, by its parameters, and what it answered
 * last. */
export type Answers = Map<
  string,
  { several: boolean; rows: Map<string, Row[]>; last: Row[] }
>

let keyOf = (params: Param[]) =>
  JSON.stringify(params, (_, v) => typeof v == 'bigint' ? `${v}n` : v)
let copied = (rows: Row[]) => rows.map((row) => ({ ...row }))

/** `engine`, keeping in `answers` what each statement answered. */
export let recorded = (engine: Engine, answers: Answers): Engine => ({
  ...engine,
  open: (path, options) => {
    let db = engine.open(path, options)
    return {
      ...db,
      prepare: (sql) => {
        let statement = db.prepare(sql)
        let kept = answers.get(sql) ??
          { several: statement.several, rows: new Map(), last: [] }
        answers.set(sql, kept)
        return {
          ...statement,
          all: (params, each) => {
            let rows = statement.all(params, each)
            kept.last = copied(rows)
            kept.rows.set(keyOf(params), kept.last)
            return rows
          },
        }
      },
    }
  },
})

let BEGIN = /^\s*begin\b/i
let END = /^\s*(commit|end|rollback)\b(?!\s+to\b)/i
let CONTROL = /^\s*(begin|commit|end|rollback|savepoint|release)\b/i

/** An engine with no database, answering as `answers` says: a graph that is
 * only read answers one question one way. Parameters never asked with (an id
 * minted for this run) get the statement's last answer. A statement nothing
 * was kept for is refused: the rehearsal has left what was recorded. */
export let replayed = (answers: Answers): Engine => ({
  open: (): Handle => {
    let open = true, within = false
    let run = (sql: string) => {
      if (BEGIN.test(sql)) within = true
      else if (END.test(sql)) within = false
    }
    let refuse = (): never => {
      throw new Error('a rehearsal only reads')
    }
    return {
      isOpen: () => open,
      inTransaction: () => within,
      exec: run,
      changes: () => 0,
      serialize: refuse,
      restore: refuse,
      extension: () => {},
      // Scalar results are already in the recorded rows; no callback runs.
      scalar: () => {},
      close: () => {
        open = false
      },
      prepare: (sql) => {
        let kept = answers.get(sql)
        if (!kept && !CONTROL.test(sql)) {
          throw new Error(`no answer was recorded for ${sql}`)
        }
        return {
          several: !!kept?.several,
          all: (params, each) => {
            run(sql)
            let rows = copied(kept?.rows.get(keyOf(params)) ?? kept?.last ?? [])
            if (each) rows.forEach(each)
            return rows
          },
          finalize: () => {},
        }
      },
    }
  },
})
