// Declared rules, evaluated. Each flat match or collection level compiles to
// one statement (@yaks/sql `rule`); this reads its rows back as bindings.
//
// Run it against a batch overlay (./overlay.ts) and the same statement reads
// the graph with the batch in it. That is the whole of "rules run before
// persistence": no flag, no second code path, a different set of tables
// underneath — the overlay is a `with` prefix of CTEs, and each covered
// component's name points at its CTE, so what changes is a name.

import type { Vocab } from '@yaks/vocab'
import type { Binding, Bundle, Match } from '@yaks/graph'
import { collected } from '@yaks/graph/declared'
import {
  type BindOpts,
  type Cte,
  type Driver,
  type On,
  type Row,
  rule,
} from '@yaks/sql'
import { scalar } from './jsonb.ts'
import { overlay } from './overlay.ts'
import { readingVocab } from './shape.ts'

/**
 * Run a compiled match and read its rows back as bindings. The statement is
 * the one above; what makes it report on a batch is the overlay under it
 * (./overlay.ts), not anything here.
 */
export let matched = (
  driver: Driver,
  m: Match,
  vocab: Vocab,
  opts: BindOpts = {},
  on: On = {},
  over: Cte[] = [],
): Binding[] =>
  // The outer match is anchored to a changed batch; a collection reads every
  // member belonging to that outer binding, including members the batch did
  // not touch.
  collected(m, (plan, anchored) => {
    let statement = rule(
      { patterns: plan.patterns },
      readingVocab(driver, vocab),
      opts,
      anchored ? on : { ...on, touched: undefined },
    )
    // The statement is not `distinct` (@yaks/sql match.ts), so a binding it
    // finds twice is kept once here.
    let seen = new Set<string>()
    return driver.query({
      ...statement,
      with: [...over, ...statement.with ?? []],
    }).flatMap((row: Row) => {
      let key = JSON.stringify(row)
      if (seen.has(key)) return []
      seen.add(key)
      return [{
        entities: plan.patterns.map((p, i) =>
          p.makes ? null : String(row[`e${i}`])
        ),
        vars: Object.fromEntries(
          statement.variables.map(([name, tag]) => [
            name,
            scalar(tag, row[`v_${name}`]),
          ]),
        ),
      }]
    })
  })

/**
 * How declared rules are evaluated (@yaks/graph `Tx.bindings`): run every match
 * against this graph with `batch` folded in.
 *
 * One overlay for the whole set — `covers` is what the rules read — and then
 * one statement per flat match or collection level under it. The overlay is a
 * `with` prefix, so it costs
 * nothing to build and nothing to tear down: every statement here simply
 * carries it.
 */
export let bindings = (
  driver: Driver,
  vocab: Vocab,
  matches: Match[],
  bundles: Bundle[],
  covers: string[],
  opts: BindOpts = {},
): Binding[][] => {
  if (!matches.length) return []
  let over = overlay(driver, vocab, bundles, covers)
  // A component the batch writes reads through its overlay, which already
  // answers for a table no write has raised; only the rest read as absent.
  if (opts.absent) {
    opts = {
      ...opts,
      absent: opts.absent.filter((c) => !over.covers.includes(c)),
    }
  }
  // What the batch is about, as the ids the overlay speaks in: the anchor
  // every match is narrowed to, so a rule asks about this batch rather than
  // about the file. With no batch there is nothing to be about and nothing to
  // anchor to: the caller is asking the match outright, which is what a
  // template invocation is.
  let touched = bundles.length
    ? [...new Set(bundles.map((b) => over.ids.get(b.entity.eid)!))]
      .filter((id) => id !== undefined)
    : undefined
  let on = {
    at: over.at,
    owned: over.owned,
    referring: over.referring,
    gone: over.gone,
    touched,
  }
  return matches.map((m) => matched(driver, m, vocab, opts, on, over.with))
}
