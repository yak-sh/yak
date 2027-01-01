// The effect this package contributes: the module a process working the effect
// pool imports at `@yaks/reach/effects`. `carry_send` delivers the row a
// `carry` names to the own graph of the person whose subscription wants it. The host lends the way there
// (`reach`), so nothing here knows what carries it.
import type { Handlers } from '@yaks/effects'
import type { Bundle, Comp, Eid } from '@yaks/graph'
import type { Vocab } from '@yaks/vocab'
import { CARRIED_PATH, type Carry, portable } from './carry.ts'

/** What a host lends this effect. */
export type Lent = {
  /** the graph of a person's own, as the `fetch` that reaches it, or null
   * where they have none now */
  /** The row as the subscription's current recipient may read it. */
  reading?: (
    person: Eid,
    row: Eid,
    query: string,
  ) => Promise<Bundle | undefined>
  reach?: (person: Eid) => Promise<typeof fetch | null>
}

/** How long a row waits before a graph that was away is asked again, in ms. */
export let AWAY = 60_000

// What a road answers for a graph that is away, as against one that refused.
let GONE = new Set([502, 503, 504])

// Why the graph did not hear this, or nothing where it did.
let away = async (r: Response | null): Promise<string | undefined> => {
  if (!r) return 'no graph of theirs is linked'
  if (GONE.has(r.status)) return `their graph is away (${r.status})`
  if (r.status != 404) return
  let said = await r.clone().json().catch(() => null) as Comp | null
  let error = said?.error as Comp | string | undefined
  let code = said?.code ?? (typeof error == 'string' ? error : error?.code)
  return code == 'no_tunnel' ? 'no graph of theirs is linked' : undefined
}

/** `carry_send`: the row sent, then marked `carry.at`. While the graph is away
 * the run waits without spending a try, so the row is kept until it returns;
 * a graph that refuses it fails the run, which is tried again as any other. */
export let effects = (
  host: { vocab: Vocab },
  { reach, reading }: Lent = {},
): Handlers => ({
  carry_send: async ({ entity: { eid } }, tx, write, attempt) => {
    let [owed] = await tx.get([eid])
    let { row: what, wanted, to, at } = (owed?.carry ?? {}) as Carry
    if (at) return
    let row: Bundle | undefined = owed
    if (what && wanted) {
      let [by] = await tx.get([wanted], ['wake', 'watch'])
      to = (by?.wake as Comp | undefined)?.for as Eid | undefined
      let watch = by?.watch as Comp | undefined
      if (
        !reading || !to || watch?.carry !== true ||
        typeof watch.query != 'string'
      ) return
      row = await reading(to, what, watch.query)
    }
    if (!to || !row || row.tombstone) return
    let go = await reach?.(to) ?? null
    let r = go && await go(`http://graph${CARRIED_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(portable(row, host.vocab)),
    })
    let why = await away(r)
    if (why) {
      await r?.body?.cancel()
      if (!attempt?.defer) throw new Error(`${eid} was not carried: ${why}`)
      return await attempt.defer(AWAY, why)
    }
    if (!r!.ok) {
      throw new Error(
        `${eid} was not carried: ${r!.status} ${
          (await r!.text()).slice(0, 300)
        }`,
      )
    }
    await r!.body?.cancel()
    await write([{
      entity: { eid },
      carry: { at: new Date().toISOString() },
    }])
  },
})
