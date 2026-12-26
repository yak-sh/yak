/**
 * The pages watching a space's Operator over its object's sockets: where each
 * one's tab is, which says where its person is, and the browser a person lends
 * the Operator through one. What a socket said is held on the socket, so it
 * outlives the object's hibernation.
 *
 * @module
 */
import type { Wire } from '@yaks/durable-object'
import { offered } from '@yaks/extension/wire'
import type { Clock } from '@yaks/fp'
import {
  type State,
  type Tab,
  tabSaid,
  tabsState,
} from '@yaks/notify/whereabouts'
import {
  type Browsers,
  browsers,
  type Lent,
  type Stands,
} from './operator-browser.ts'
import { paged } from './operator-kernel-marks.ts'
import { tabStarts } from './operator-named.ts'

// The read a page's socket was opened with (./operator-api.ts), where its tab
// is, once it said, and who lends their browser through it, once it said that.
type Paged = {
  read?: { person?: string; administrative?: boolean }
  tab?: Tab
  lends?: Lent
}

// What a page says of its tab, none for any other frame.
let tabOf = (data: string | ArrayBuffer) => {
  try {
    let said = JSON.parse(String(data))
    let tab = tabSaid(said)
    return tab && { tab, warm: said.warm === true }
  } catch { /* not a tab's say */ }
}

/** What an object lends its pages. */
export type PagesHost = {
  /** the sockets open on the object */
  sockets: () => Wire[]
  /** the space the object is, once known */
  space: () => Promise<string | undefined>
  /** whether the person who lent a browser still writes in the space */
  stands: Stands
  /** keeps where a person is on this Operator, across their tabs */
  present: (
    said: { person: string; place: string; state: State },
  ) => Promise<void>
  /** whether the Operator is made */
  working: () => boolean
  /** readies the Operator for a person at their tab */
  warm: (person: string) => Promise<unknown>
  /** runs work a frame starts, measured by its name */
  run: (name: string, work: () => Promise<unknown>) => Promise<unknown>
  /** keeps the object up for work no frame waits on */
  hold: (work: Promise<unknown>) => void
  report: (error: unknown) => void
  clock?: Clock
}

/** An object's pages: the browsers lent through them, and what its sockets'
 * runtime asks of it (@yaks/durable-object `Opened`). */
export type Pages = {
  browsers: Browsers<Wire>
  admit: (ws: Wire) => boolean
  frame: (
    ws: Wire,
    data: string | ArrayBuffer,
    take: () => Promise<boolean>,
  ) => Promise<unknown>
  closed: (ws: Wire) => Promise<void>
}

/** The pages on one object's sockets. */
export let pages = (host: PagesHost): Pages => {
  let held = (ws: Wire) => (ws.deserializeAttachment() ?? {}) as Paged
  let lent = browsers<Wire>(
    host.sockets,
    (ws) => held(ws).lends ?? null,
    host.stands,
    host.clock,
  )

  // Where `person` is, by all their tabs here but `closing`.
  let present = async (person: string, closing?: Wire) => {
    let tabs = host.sockets().filter((ws) => ws != closing).flatMap((ws) => {
      let at = held(ws)
      return paged(at) && at.tab && at.read?.person == person ? [at.tab] : []
    })
    let place = await host.space()
    if (place) await host.present({ person, place, state: tabsState(tabs) })
  }

  // The Operator's calls to the person's browser go down the socket it was
  // lent through.
  let lend = async (ws: Wire, offer: Pick<Lent, 'screen'>) => {
    let { read, lends } = held(ws)
    if (!read?.person || lends) return
    let space = await host.space()
    if (!space) return
    // Read again: the store may have kept a subscription on it meanwhile.
    ws.serializeAttachment({
      ...held(ws),
      lends: {
        person: read.person,
        space,
        ...offer,
        ...read.administrative ? { administrative: true } : {},
      },
    })
    lent.lent(ws)
  }

  return {
    browsers: lent,
    // Only a page reading the Operator's store is heard on a socket.
    admit: (ws) => paged(ws.deserializeAttachment()),
    // A page saying where its tab is (`{tab}`) says where its person is; one
    // saying it lends their browser (@yaks/extension/wire `LENDS`) is sent the
    // Operator's browser calls, and answers them. Any other frame is its
    // sockets' to read.
    frame: async (ws, data, take) => {
      let offer = offered(data)
      if (offer) return await lend(ws, offer)
      if (lent.heard(ws, data)) return
      let at = held(ws), said = tabOf(data), person = at.read?.person
      if (!said || !person) return await take()
      let starts = tabStarts(said, host.working())
      if (!said.warm) ws.serializeAttachment({ ...at, tab: said.tab })
      if (starts.warm) {
        host.hold(host.run('warm', () => host.warm(person)).catch(host.report))
      }
      if (starts.present) await host.run('whereabouts', () => present(person))
    },
    closed: async (ws) => {
      let { tab, read, lends } = held(ws)
      // The calls asked of a browser lent through it fail at once, rather than
      // waiting out their time.
      if (lends) lent.gone(ws)
      if (tab && read?.person) await present(read.person, ws)
    },
  }
}
