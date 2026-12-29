// What follows a credential given for a connection (`connection_given`,
// ./vocab.json): once its new key or grant is sealed in the vault, the marks
// the old one's calls left come off, its integration's check is called and
// marks what the service says (./answers.ts), the key goes to each place the
// connection's `keep` names, through the keeper the host lends under that name
// (@yaks/host/keepers), and the tasks that ask for it are completed. This
// package names no keeper: where a key goes is the ask's data, and how it gets
// there is the host's. A grant refreshed behind a connection that works is
// sealed the same way, and is not checked again.
//
// A key the service refuses is the person's to give again: the check marks the
// connection `refused`, so the task's paste box shows once more, and the run
// ends without failing. A keeper that cannot keep it fails the run, which the pool
// retries and reports, and the task stays open.

import type { Handler } from '@yaks/effects'
import type { Bundle, Comp, Eid } from '@yaks/graph'
import type { Keeper, Place } from '@yaks/host/keepers'
import { line } from '@yaks/query'
import { reveal, type Vault } from '@yaks/secrets'
import { type Ctx, probe } from './connections.ts'
import { keyed, known } from './integrations.ts'
import { holds, refusesKey } from './answers.ts'
import { callsOf, VAULTED } from './limits.ts'
import { givenFor } from './limits.ts'
import { ANSWERED, ASKS, CONNECTION, REFUSED } from './identity.ts'

/** What it needs of the host: its graph, its vault, and the keepers it lends. */
export type Host = {
  graph: Ctx['graph']
  vault: Vault
  keepers?: Readonly<Record<string, Keeper>>
  fetch?: typeof fetch
  observed?: Ctx['observed']
}

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp

/** The keeper `place` names, or why it cannot keep the key now. */
let keeperOf = (host: Host, place: Place): Keeper => {
  let keeper = host.keepers?.[place.via]
  if (!keeper) throw new Error(`nothing lends the keeper ${place.via}`)
  let waiting = keeper.waiting?.()
  if (waiting) throw new Error(`the keeper ${place.via} is ${waiting}`)
  return keeper
}

/** Whether the service takes the credential just given, by the integration's
 * check; one with no check is taken as given. */
let works = async (host: Host, eid: Eid): Promise<boolean> => {
  let res = await probe(
    {
      graph: host.graph,
      vault: host.vault,
      fetch: host.fetch,
      observed: host.observed,
    },
    eid,
    true,
  )
  if (!res || res.ok) return true
  if (refusesKey(res.status, true)) return false
  throw new Error(`the check of ${eid} answered ${res.status}`)
}

/** The handler: check, keep, then complete the asks. */
export let given = (host: Host): Handler => async (event, _tx, write) => {
  let eid = event.entity.eid
  let read = host.graph.read
  let [b] = await read(line`.entity.eid=${eid}&.${CONNECTION}&*`)
  let c = comp(b, CONNECTION)
  if (!holds(b)) return
  let keep = (c.keep ?? []) as Place[]
  let asks = await read(line`.edge.to=${eid}&.${ASKS}&.edge`)
  let i = await known(read, String(c.integration))
  // A key a page wrote itself (./form.ts) is recorded here.
  if (i) await givenFor(host.vault, i, b)
  // A refreshed grant behind a connection that works is not checked again.
  let renewed = !!i && !keyed(i) && !!b[ANSWERED] && !b[REFUSED]
  if (renewed && !keep.length && !asks.length) return
  // The write that gave the credential shed the old marks (./paste.ts,
  // connections.ts `keepGrant`); shedding them here, later, took off a
  // refusal the new credential had already earned (bug aa7d9ec0).
  if (!await works(host, eid)) return
  if (keep.length) {
    // `keep` is ordinary graph data, so a limited key would leave by it.
    if (await callsOf(host.vault, b)) throw new Error(VAULTED)
    let name = String(comp(b, 'secret').name)
    let value = await reveal(host.vault, name, { env: () => undefined })
    if (!value) throw new Error(`${name} holds no key to keep`)
    for (let place of keep) await keeperOf(host, place).keep(place.at, value)
  }
  let tasks = asks.map((l) => String(comp(l, 'edge').from))
  let open = tasks.length
    ? await read(line`.entity.eid=${tasks}&.task&!completed&!cancelled`)
    : []
  if (open.length) {
    await write(
      open.map((t) => ({ entity: { eid: t.entity.eid }, completed: {} })),
    )
  }
}
