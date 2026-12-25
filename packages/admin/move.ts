// `yak admin move`: a sweep of yaks.app's stores for the store mover
// (workers/yak/mover.ts, D-45640). One store at a time, each rehearses every
// rule or is woken to move what it owes, and says so as the sweep goes, with
// how long it took to answer: a store cannot time itself, since a Worker's
// clock stands still while its code runs. A
// wake is paced, a few stores a minute, so the platform is never woken all at
// once; a rehearsal holds one store at a time and needs no pace. A store that
// fails is said and the sweep goes on: the report is the point.
import { Interrupted } from '@yaks/tools/errors'
import type { Rehearsal, Standing, Swept } from '@yaks/admin/mover'

/** What one store answers the sweep: woken, also the alarm it then holds. */
export type Asked = {
  store: string
  /** the kind it keeps (@yaks/durable-object/kind), null where none */
  kind?: string | null
  rules: (Rehearsal | Standing)[]
  alarm?: string | null
}

/** A display address or its immutable physical handle selects the same store;
 * several, comma apart, select the stores of each (a stopped sweep names the
 * handles of what is left that way). */
export let select = (stores: Swept[], where?: string): Swept[] => {
  let names = where?.split(',').filter(Boolean) ?? []
  return stores.filter((store) =>
    !names.length ||
    names.some((where) =>
      [store.at, store.store].some((name) =>
        name == where || name.startsWith(`${where}/`)
      )
    )
  )
}

/** A rule's mark from what a sweep's line calls it, or the mark itself. */
/// marked('frozen/1') -> 'yak/store/frozen/1'
/// marked('yak/store/frozen/1') -> 'yak/store/frozen/1'
export let marked = (rule: string): string =>
  rule.startsWith('yak/store/') ? rule : `yak/store/${rule}`

let ms = (n: number) =>
  n < 1000 ? `${Math.round(n)}ms` : `${(n / 1000).toFixed(1)}s`

let rehearsed = (r: Rehearsal) =>
  r.failed
    ? `failed: ${r.failed}`
    : r.unspoken
    ? `speaks no .${r.unspoken}`
    : `${r.rows} rows, ${r.moved} moved in ${r.batches} batches${
      r.past ? ', more to go' : ''
    }`

let standing = (s: Standing) =>
  !s.live
    ? 'rehearsal only'
    : s.failed
    ? `failed after ${s.moved ?? 0}: ${s.failed}`
    : s.done
    ? `done ${s.done.slice(0, 10)}, ${s.moved} moved`
    : `${s.moved ?? 0} moved so far`

/** One rule's line in one store. */
export let line = (at: string, r: Rehearsal | Standing) =>
  `${at}  ${r.mark.replace(/^yak\/store\//, '')}  ${
    'rows' in r ? rehearsed(r) : standing(r)
  }${r.forwarded == null ? '' : `, ${r.forwarded} forwarded`}`

// A store's lines, and how long it took to answer.
// Woken, a store says the alarm it then holds: the mover moves only from it,
// so one long past is one that never comes.
let held = (a: Asked) =>
  (a.alarm === undefined ? '' : a.alarm ? `  alarm ${a.alarm}` : '  no alarm') +
  (a.kind === null ? '  no kind' : '')

let lines = (at: string, a: Asked, took: number) =>
  a.rules.length
    ? a.rules.map((r, i) =>
      line(at, r) + (i ? '' : `  (${ms(took)})${held(a)}`)
    )
    : [`${at}  no rules  (${ms(took)})${held(a)}`]

/** A pause that ends early where `stopping` does. */
export let wait = (ms: number, stopping: AbortSignal): Promise<void> =>
  new Promise<void>((go) => {
    if (stopping.aborted) return go()
    let t = setTimeout(go, ms)
    stopping.addEventListener('abort', () => (clearTimeout(t), go()), {
      once: true,
    })
  })

/** Every store asked in turn, each line said as it comes; answers the
 * summary. `pace` is stores a minute, 0 for each as soon as the last one
 * answers. A `rule` no store answered for, as when it is mistyped, is said. A
 * sweep that `stopping` cuts short is not a summary but an
 * Interrupted naming the stores never asked, as a `where` to ask them. */
export let sweep = async (o: {
  stores: Swept[]
  ask: (store: string) => Promise<Asked>
  pace: number
  rule?: string
  out: (line: string) => void
  stopping: AbortSignal
}): Promise<string[]> => {
  let asked = 0
  let answered = false
  let failed: string[] = []
  let unkind = 0
  let rows: number | null = null
  let forwarded: number | null = null
  let slow = { at: '', ms: 0 }
  for (let s of o.stores) {
    if (asked && o.pace) await wait(60_000 / o.pace, o.stopping)
    if (o.stopping.aborted) break
    asked++
    let start = performance.now()
    try {
      let a = await o.ask(s.store)
      let took = performance.now() - start
      for (let l of lines(s.at, a, took)) o.out(l)
      if (took > slow.ms) slow = { at: s.at, ms: took }
      if (a.rules.length) answered = true
      if (a.kind === null) unkind++
      if (a.rules.some((r) => r.failed)) failed.push(s.at)
      for (let r of a.rules) {
        if ('rows' in r) rows = (rows ?? 0) + r.rows
        if (r.forwarded != null) forwarded = (forwarded ?? 0) + r.forwarded
      }
    } catch (e) {
      failed.push(s.at)
      o.out(`${s.at}  failed: ${e instanceof Error ? e.message : e}`)
    }
  }
  let left = o.stores.slice(asked)
  if (left.length) {
    // By handle: a display address can be shared, or hold a space.
    let names = left.map((s) => s.store)
    throw new Interrupted(
      `the sweep stopped: ${asked} of ${o.stores.length} stores asked, ` +
        `${failed.length} failed, ${names.length} never asked. ` +
        `Ask them with --where ${names.join(',')}`,
    )
  }
  return [
    `${asked} of ${o.stores.length} stores asked, ${failed.length} failed` +
    (failed.length ? `: ${failed.join(', ')}` : ''),
    ...(o.rule && !answered ? [`no store asked rehearsed ${o.rule}`] : []),
    ...(unkind ? [`${unkind} stores keep no kind`] : []),
    ...(rows == null ? [] : [`${rows} rows found`]),
    ...(forwarded == null ? [] : [`${forwarded} records forwarded`]),
    ...(slow.at ? [`slowest answer ${ms(slow.ms)}, from ${slow.at}`] : []),
  ]
}
