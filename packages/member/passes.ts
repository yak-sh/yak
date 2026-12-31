// A pass is a link to an app that its holder, a browser, carries on every
// request: what rows it opens and changes, how many files it uploads, and when
// it works (`pass{read, write, uploads, from, until}`). The host checks the
// link and names the passes a request holds (ReadOpts `passes`); what they open
// is answered here, from the pass rows in the same store as the rows they open.
import type { Bundle, Comp } from '@yaks/graph'
import { absent, and, or, type Query } from '@yaks/query'
import type { Vocab } from '@yaks/vocab'
import { abilityQuery } from './ability.ts'

/** The component a pass is. */
export let PASS = 'pass'

let time = (v: unknown) => typeof v == 'string' ? Date.parse(v) : NaN

/** Whether a pass works at `now`: it has begun, and it is not over.
 *
 * ```ts
 * import { passOpen } from '@yaks/member/passes'
 * import { assertEquals } from '@std/assert'
 * let day = { from: '2027-06-12T14:00:00Z', until: '2027-06-13T14:00:00Z' }
 * let at = (iso: string) => passOpen(day, Date.parse(iso))
 * assertEquals(
 *   [at('2027-06-12T13:59:59Z'), at('2027-06-12T14:00:00Z'), at('2027-06-13T14:00:00Z')],
 *   [false, true, false],
 * )
 * assertEquals(passOpen({}, 0), true)
 * assertEquals(passOpen(undefined, 0), false)
 * ```
 */
export let passOpen = (pass: Comp | null | undefined, now: number): boolean =>
  !!pass && !(time(pass.from) > now) && !(time(pass.until) <= now)

/** How many files one browser may still upload with a pass, having uploaded
 * `used` with it already. */
export let passLeft = (pass: Comp | null | undefined, used: number): number =>
  Math.max(0, (typeof pass?.uploads == 'number' ? pass.uploads : 0) - used)

let none = and(absent('entity.eid'))

// The rows the working passes among `rows` name for one act, any of them. A
// pass that is over, names none, or whose query a later release no longer
// understands adds nothing.
let naming = (act: 'read' | 'write') =>
(
  vocab: Vocab,
  rows: readonly Bundle[],
  now: number,
): Query => {
  let arms: Query[] = []
  for (let row of rows) {
    let pass = row[PASS] as Comp | undefined
    if (!passOpen(pass, now) || typeof pass![act] != 'string') continue
    try {
      arms.push(abilityQuery(vocab, pass![act] as string))
    } catch {
      // The query names a word the app's vocabulary retired: nothing.
    }
  }
  return arms.length ? and(or(...arms)) : none
}

/** The rows the passes among `rows` open for reading at `now`. */
export let passReads: ReturnType<typeof naming> = naming('read')

/** The rows the passes among `rows` let their holder change at `now`, as an
 * app role's write ability does: a row is one before the write and after. */
export let passWrites: ReturnType<typeof naming> = naming('write')

/** Whether any pass among `rows` lets its holder change rows at `now`. */
export let passesWrite = (rows: readonly Bundle[], now: number): boolean =>
  rows.some((row) => {
    let pass = row[PASS] as Comp | undefined
    return passOpen(pass, now) && typeof pass!.write == 'string'
  })
