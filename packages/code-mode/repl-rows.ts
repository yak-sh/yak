// A REPL's rows in the graph that keeps it (./vocab.ts): the
// `repl{app, until}` code_mode starts with `repl: "new"`, and a
// `cell{repl, script, answer}` for each script run in it. What the cells keep
// (their top-level values, `storage`) lives in the REPL's own object
// (./repl-object.ts), which drops it at `until`.
import { type Bundle, type Graph, mint } from '@yaks/graph'
import { line, whole } from '@yaks/query'
import type { Answer } from './mod.ts'
import { refuse } from '@yaks/tools/arguments'

/** How long a REPL lasts after its last cell. */
export let LASTS: number = 60 * 60_000

/** The graph REPLs are kept in, held here or reached over a wire. */
export type ReplStore = {
  read(q: string): Promise<Bundle[]>
  apply(bundles: Bundle[], by: string): Promise<unknown>
}

/** A graph this process holds, as its REPLs are kept in it. */
export let storeIn = (g: Graph): ReplStore => ({
  read: async (q) => await g.read(whole(q)),
  apply: async (bundles, by) =>
    await g.apply(bundles.map((b) => ({ ...b, $actor: { by } }))),
})

let until = (now: number) => new Date(now + LASTS).toISOString()

/** The REPL a cell runs in: a new one for `"new"`, else the one named, while
 * it lasts. */
export let opened = async (
  store: ReplStore,
  asked: string,
  { person, app, now }: { person: string; app?: string; now: number },
): Promise<string> => {
  if (asked == 'new') {
    let eid = mint()
    await store.apply([{
      entity: { eid },
      repl: { ...app ? { app } : {}, until: until(now) },
    }], person)
    return eid
  }
  let [row] = await store.read(line`.entity.eid=${asked}&.repl`)
  let ends = (row?.repl as { until?: string } | undefined)?.until
  if (!ends) {
    throw refuse('missing', `no REPL is ${asked}; start one with repl: "new"`)
  }
  if (Date.parse(ends) <= now) {
    throw refuse(
      'expired',
      `REPL ${asked} ended at ${ends}, an hour after its last cell, and its ` +
        'values and storage are gone; start another with repl: "new"',
    )
  }
  return asked
}

// The most of an answer a cell keeps; a larger one keeps its receipts and
// error, and in place of its value, the answer's length (`unkept`).
let KEPT = 64 * 1024

/** A cell and its answer, and the REPL lasting an hour past it. */
export let ran = async (
  store: ReplStore,
  repl: string,
  script: string,
  answer: Answer,
  { person, now }: { person: string; now: number },
): Promise<void> => {
  let whole = JSON.stringify(answer)
  let kept = new TextEncoder().encode(whole).length <= KEPT
    ? answer
    : { ...answer, value: null, unkept: whole.length }
  await store.apply([
    { entity: { eid: mint() }, cell: { repl, script, answer: kept } },
    { entity: { eid: repl }, repl: { until: until(now) } },
  ], person)
}
