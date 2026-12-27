/**
 * Where a person is on a store's pages, from what the tabs of their open
 * sockets say. On an app's pages, that app is where they are. A directory
 * socket that follows a signed-in page (`PAGE_PRESENCE`) counts toward what
 * their friends see. The host lends the sockets, the graph and what tells
 * the directory.
 *
 * @module
 */
import type { Wire } from '@yaks/durable-object'
import type { Bundle, Graph, ReadOpts } from '@yaks/graph'
import {
  pageWhereabouts,
  pageWord,
  type Row,
  type Said,
  type Tab,
  tabActivity,
  tabsState,
} from '@yaks/notify/whereabouts'
import { line } from '@yaks/query'
import { PAGE_PRESENCE, presenceWatches } from './person-lines.ts'

/** What a page's socket holds of its reader and tab. */
type Paging = { read?: ReadOpts; tab?: Tab; page?: true }

/** What a host lends the presence on its store's pages. */
export type PagePresenceHost = {
  /** the open sockets, those of a tag where one is named */
  sockets: (tag?: string) => Wire[]
  /** the store's main graph, once `started` */
  graph: () => Graph
  started: () => Promise<unknown>
  /** settled once the sockets a sleep left are watched again */
  watched: () => void | Promise<void>
  /** the app the store holds, which is never a person on its own pages */
  app: () => string | null | undefined
  /** where these pages are: an app's own, none for the directory */
  place: () => string | null | undefined
  /** tells the directory; null where the host reaches none */
  present: () => ((said: Said) => Promise<void>) | null
  write: (rows: Bundle[]) => unknown
  /** asks again the friends' lines a change of activity moves */
  hear: (
    watch: Awaited<ReturnType<typeof presenceWatches>>,
  ) => unknown
  now: () => number
  /** keeps work past the answer, and reports its failure */
  hold: (work: Promise<void>) => void
}

export type PagePresence = {
  /** how a person's page socket is held; undefined for any other socket */
  opening: (
    request: Request,
    person: string | null | undefined,
  ) => { tags: string[]; opened: (ws: Wire) => void } | undefined
  /** a socket said its tab */
  said: (ws: Wire, tab: Tab) => Promise<void>
  /** a socket is closing */
  closed: (ws: Wire) => Promise<void>
  /** where these people are, as a graph and the open tabs say */
  whereabouts: (graph: Graph, people: string[]) => Promise<Row[]>
}

let QUIET: Tab = { visible: false, focused: false }

let tagOf = (person: string) => `page:${person}`

let holds = (ws: Wire) => ws.deserializeAttachment() as Paging | null

/** The presence of people on a store's pages. */
export let pagePresence = (host: PagePresenceHost): PagePresence => {
  let tabsOf = (person: string, except?: Wire): Tab[] =>
    host.sockets(tagOf(person)).flatMap((ws) => {
      if (ws == except || ws.readyState != 1) return []
      let held = holds(ws)
      return held?.page ? [held.tab ?? QUIET] : []
    })

  // A tab's change only moves the friends read if it changes the aggregate.
  // The first open and last close also keep a timestamp for last seen.
  let changed = async (
    person: string,
    ws: Wire,
    before?: Tab,
    after?: Tab,
  ) => {
    if (
      tabActivity(before ? [before] : []) == tabActivity(after ? [after] : [])
    ) {
      return
    }
    let tabs = tabsOf(person, ws)
    let was = tabActivity(before ? [...tabs, before] : tabs)
    let now = tabActivity(after ? [...tabs, after] : tabs)
    if (was == now) return
    await host.started()
    await host.watched()
    if (was == 'offline' || now == 'offline') {
      await host.write([
        pageWord(person, now == 'offline' ? 'away' : 'open', host.now()),
      ])
    } else {
      await host.hear(await presenceWatches(host.graph().read, [person]))
    }
  }

  // Told across every socket of the person's that said its tab, all but `ws`
  // when it is closing. A hibernated socket's frame can be the one that wakes
  // the store, so the store starts before its words are read.
  let told = async (ws: Wire, closing: boolean) => {
    let held = holds(ws), person = held?.read?.person
    if (!held?.tab || !person || held.read?.administrative) return
    let present = host.present()
    if (!present) return
    await host.started()
    if (person == host.app()) return
    let tabs = host.sockets().flatMap((w) => {
      let h = holds(w)
      return h?.tab && h.read?.person == person && !h.read.administrative &&
          !(closing && w == ws)
        ? [h.tab]
        : []
    })
    let place = host.place()
    await present({
      person,
      channel: 'apps',
      ...place ? { place } : {},
      state: tabsState(tabs),
    })
  }

  return {
    opening: (request, person) =>
      person && request.headers.get(PAGE_PRESENCE) == '1'
        ? {
          tags: [tagOf(person)],
          opened: (ws) => {
            ws.serializeAttachment({ ...holds(ws), page: true })
            host.hold(changed(person, ws, undefined, QUIET))
          },
        }
        : undefined,
    said: async (ws, tab) => {
      let held = holds(ws)
      ws.serializeAttachment({ ...held, tab })
      if (!held?.page) return await told(ws, false)
      let person = held.read?.person
      if (person) await changed(person, ws, held.tab ?? QUIET, tab)
    },
    closed: async (ws) => {
      let held = holds(ws), person = held?.read?.person
      if (!held?.page || !person) return await told(ws, true)
      ws.serializeAttachment({ ...held, page: undefined })
      await changed(person, ws, held.tab ?? QUIET)
    },
    whereabouts: async (graph, people) => {
      if (!people.length) return []
      let rows = await graph.read(
        line`.whereabouts.person=${people}&*`,
      ) as Row[]
      return people.flatMap((person) =>
        pageWhereabouts(
          rows.filter((row) => row.whereabouts?.person == person),
          person,
          tabsOf(person),
          host.now(),
        )
      )
    },
  }
}
