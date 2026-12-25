// Directory rows that hold or cancel a person's browser sessions.
import { identityEid } from '@yaks/graph/identity'
import type { Bundle } from '@yaks/graph'
import { instrumentEid } from '@yaks/platform/instrument'
import type { BrowserSession } from '@yaks/platform/directory-types'
export type { BrowserSession }

export type SessionSeed = Omit<BrowserSession, 'person' | 'at'>

export let sessionRow = (seed: SessionSeed, person: string): Bundle => ({
  entity: { eid: seed.eid },
  browser_session: {
    person,
    via: instrumentEid(seed.via),
    until: seed.until,
    agent: seed.agent,
    ...seed.place ? { place: seed.place } : {},
  },
})

/** Old cookies and page tokens find the same session before they name a row. */
export let prior = (person: string, via: string): string =>
  identityEid('browser_session', [person, instrumentEid(via)])

/** Keep the cancellation until every pre-migration copy could have expired. */
export let ending = (session: BrowserSession): Bundle[] => {
  let ids = new Set([session.eid, prior(session.person, session.via)])
  return [...ids].map((eid) => ({
    entity: { eid },
    browser_session: {
      person: session.person,
      via: session.via,
      until: session.until,
      agent: session.agent,
    },
    cancelled: {},
  }))
}

/** Cancel every held browser and all rowless legacy copies in one write. */
export let ended = (person: string, all: BrowserSession[]): Bundle[] => [
  { entity: { eid: person }, sessions_ended: {} },
  ...all.flatMap(ending),
]
