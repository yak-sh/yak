import { instrumentEid } from '@yaks/platform/instrument'
import { claim, settled, type Visit, visitAt } from './visits.ts'
import type { Ledger } from '@yaks/platform/directory-types'
import { storeName } from '@yaks/platform/names'
import type { App, Space } from '@yaks/platform/directory-types'
import { grantEid } from '@yaks/platform/app-authority'
import type { Bundle } from '@yaks/graph'
import type { singleFlight } from '@yaks/fp'

type Host = {
  ledger: Ledger
  inFlight: ReturnType<typeof singleFlight>
  copy: (from: string, to: string) => Promise<void>
  apply: (store: string, rows: Bundle[]) => Promise<unknown>
  clear: (store: string) => Promise<unknown>
}

// The births under way, by app and browser, shared within a request
// (@yaks/workerd/shared). Two requests that write at once each bear one; the edge
// keeps the first, and the other's copy is emptied (`settled`).
let births = {}

/**
 * A store of this browser's own, copied from the app's sample at one instant,
 * then written on its edge (@yaks/visits/visits `settled`). Answers the
 * store the edge holds, which is another birth's where one won the race; the
 * loser's copy is emptied. A browser someone is signed in on is theirs before
 * the copy is made (`claim`, the way attribution.ts `claimed` writes it at
 * sign-in), so what they make there is claimed from its first write, and no
 * sweep takes it for nobody's. Their editor grant is stored in the copy
 * before the edge exposes it, even if the first write never commits.
 */
export let born = (
  host: Host,
  space: Space,
  app: App,
  via: string,
  by: string | null,
  now: Date = new Date(),
): Promise<Visit> => {
  let key = `${app.eid} ${instrumentEid(via)}`
  return host.inFlight(births, key, () => bear(host, space, app, via, by, now))
}

let bear = async (
  host: Host,
  space: Space,
  app: App,
  via: string,
  by: string | null,
  now: Date,
): Promise<Visit> => {
  let l = host.ledger
  if (by) await claim(l, via, by)
  let visit: Visit = {
    ...visitAt(storeName(space, app), crypto.randomUUID()),
    seen: now.toISOString(),
    adopted: null,
  }
  await host.copy(app.demo!.store, visit.store)
  if (by) await grantEditor(host, visit.store, app.eid, by)
  let kept = await settled(l, via, app.eid, visit)
  if (kept.store != visit.store) await host.clear(visit.store)
  return kept
}

// Scope the grant to the published app, as the write vouch does. Installing
// keeps the row in the same store but does not grant standing on the new app.
let grantEditor = async (
  host: Host,
  store: string,
  app: string,
  person: string,
) => {
  try {
    await host.apply(store, [
      { entity: { eid: person }, person: {} },
      {
        entity: { eid: grantEid(app, person) },
        grant: { app, person, access: 'editor' },
      },
    ])
  } catch (error) {
    await host.clear(store)
    throw error
  }
}
