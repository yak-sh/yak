/**
 * The page graph's socket: every line a tab watches, across every store its
 * person reaches, on the one socket their object holds.
 *
 * @module
 */
import type { Donations } from '@yaks/selling/donation-loans'
import { attach } from '@yaks/api'
import { type Kept, watched } from '@yaks/api/reached'
import { ownedSpace } from '@yaks/billing/plan-reads'
import { connectionsMoved, pageAsked } from '@yaks/connections/connections-page'
import { ACTIVITY_LINE, ACTIVITY_WS } from '@yaks/connector/connected-activity'
import { wireOf } from '@yaks/connector/person-wire'
import { FRIENDS } from '@yaks/dashboard/account-rows'
import { AGENTS, GRANTS } from '@yaks/dashboard/agents'
import { fixesSpace } from '@yaks/dashboard/dashboard'
import { sideApps } from '@yaks/dashboard/side-rows'
import { repairsSpace } from '@yaks/dashboard/space-apps'
import { cardsSpace } from '@yaks/dashboard/update-rows'
import {
  UPDATE_WAITING,
  waitingFrom,
  watchWaiting,
} from '@yaks/dashboard/update-waiting'
import { PAGE_PRESENCE, personLine } from '@yaks/directory/person-lines'
import { doorOf } from '@yaks/durable-object/door'
import { type Tab, tabSaid } from '@yaks/notify/whereabouts'
import { nobody, vouched, type Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { Seat } from '@yaks/platform/directory-decisions'
import { upgrading } from '@yaks/platform/routes'
import { paymentPart } from '@yaks/selling/payment-rows'
import { KERNEL } from '@yaks/store/meta'
import type { Reach } from '@yaks/store/store-reach'
import { rereading, socketsOf } from '@yaks/store/store-sockets'
import { workerUpgrade } from '@yaks/workerd'
import { defect } from '@yaks/workerd/defects'
import {
  caller as callerVersion,
  newer,
  versionOf,
} from '@yaks/workerd/worker-version'
import { makingApp } from './app-canvas.ts'
import { draftsSpace } from './operator-drafts.ts'
import { matchesAsked } from './operator-matches.ts'
import { seated } from './operator-seat.ts'
import { settingsSpace } from './operator-settings.ts'
import { talkAsked, warmTalk } from './operator-talk.ts'
import { appPartAsked, partsAsked } from './operator-part.ts'
import {
  type PageEnv,
  type PageHost,
  pageReads,
  refused,
  signIn,
  TAGS,
} from './page-graph-reads.ts'

// What a page graph's socket says of its tab (@yaks/notify `tabSaid`), none
// for any other message.
let tabOf = (data: unknown): Tab | undefined => {
  if (typeof data != 'string') return
  try {
    return tabSaid(JSON.parse(data))
  } catch { /* not a tab's say */ }
}

/** Who a page graph's socket is for, as the kernel read the browser's
 * session, said to the object that holds the socket (`pageGraph`) as JSON, so
 * all of it travels. The kernel carries the upgrade with none of the
 * browser's own `x-yak-` words (build-door.ts `carried`). */
export let WHO = 'x-yak-who'

// How an object on older code than the kernel's declines a tab's socket.
export let OLDER = 409

/** A person's page graph sockets, over what a host lends. */
export let pageSocket = <E extends PageEnv>(
  host: PageHost<E>,
): (env: E) => { fetch: (req: Request) => Promise<Response> } => {
  let reading = pageReads(host)

  // The tab's socket for `who`, signed in as `person`, as its person's object
  // holds it (`pageGraph`): each line the page graph watches, across every
  // store the person reaches, on the one socket.
  let socketFor = (
    req: Request,
    env: E,
    dir: Directory,
    who: Who,
    person: string,
  ): Response => {
    let url = new URL(req.url)
    let {
      caller,
      reach,
      seatIn,
      visitsOf,
      repairsOf,
      once,
      readOnce,
      owning,
      connectionsAt,
    } = reading(env, dir, who, person)
    let stores: Promise<Reach[]> | undefined
    // The tab's lines at one store share one socket there: the directory
    // and each space's Operator see a socket per tab, not per line.
    let watching = socketsOf()
    let { socket, response } = workerUpgrade(req)
    // Where the tab is (@yaks/notify/tab), as the page graph last said it,
    // said on to each Operator whose conversation the tab watches, which
    // keeps it as the person's whereabouts there (build.ts).
    let tab: Tab | undefined
    let sayers = new Set<(tab: Tab) => void>()
    socket.addEventListener('message', (e) => {
      let said = tabOf(e.data)
      if (!said) return
      tab = said
      for (let say of sayers) say(said)
    })
    // Each socket that says the tab is told only what changed of it: the
    // friends watch's directory socket (on every framed page) and each
    // Operator's conversation alike hear its visibility, focus or idle
    // moving, never the same tab said again.
    let sayTab = (say: (frame: unknown) => void, keepWarm = false) => {
      let last: Tab | undefined
      let warmth = keepWarm ? warmTalk(say, env.CLOCK) : undefined
      let told = (next: Tab) => {
        if (
          next.visible == last?.visible && next.focused == last.focused &&
          next.idle == last.idle
        ) {
          return
        }
        last = next
        warmth?.show(next)
        say({ tab: next })
      }
      if (tab) told(tab)
      sayers.add(told)
      return () => {
        warmth?.close()
        sayers.delete(told)
      }
    }
    // A line the space's Operator store answers of the person, on the
    // tab's socket there, opened with the seat read here: the object takes
    // the kernel's word for it (build-door.ts `seated`), so a socket that
    // opens again, as every tab's does when the object takes new code,
    // costs the directory nothing. One the object closed because the seat
    // moved opens again with the seat read anew, and not at all once it is
    // gone. A space they do not write in is answered with nothing.
    let operating = (
      space: string,
      line: string,
      sink: (frame: Kept) => void,
      saying?: (say: (frame: unknown) => void) => () => void,
    ) => {
      let closed = false
      let stop: (() => void) | undefined
      seatIn(space).then((seat) => {
        if (closed) return
        if (!seat) return sink({ bundles: [], reset: true })
        let ask = host.builderOf(env, space)
        let held = (seat: Pick<Seat, 'space' | 'role'>) =>
          seated(seat.space, { ...who, role: seat.role })
        stop = watching(
          doorOf((req) => ask(() => req)),
          seat.space.slug,
          line,
          sink,
          held(seat),
          '/api/waiting/ws',
          saying,
          async () => {
            let now = await seatIn(space)
            return now && held(now)
          },
        )
      }, (error) => closed || sink({ refused: error }))
      return () => {
        closed = true
        stop?.()
      }
    }
    attach(
      watched({
        watch: (line, sink) => {
          if (line == ACTIVITY_LINE) {
            if (!env.WIRE || req.headers.get('origin') != url.origin) {
              sink({ bundles: [], reset: true })
              return () => {}
            }
            let ask = wireOf(env, person)
            return watching(
              doorOf((req) => ask(() => req)),
              'connected activity',
              line,
              sink,
              {},
              ACTIVITY_WS,
            )
          }
          // A read of the person the directory answers live.
          let personal = (emit: (frame: Kept) => void, of = line) =>
            watching(
              host.directoryDoor(env),
              'directory',
              of,
              emit,
              {
                ...vouched(who),
                ...KERNEL,
                ...of == FRIENDS ? { [PAGE_PRESENCE]: '1' } : {},
              },
              '/person/ws',
              of == FRIENDS ? sayTab : undefined,
            )
          // What no store holds of a space's payments, read again each
          // time the directory says its row moved.
          let paid = paymentPart(line)
          if (paid && paid.part != 'allowances') {
            let { part, space: eid } = paid
            let asked = 0
            return personal((frame) => {
              if (frame.refused) return sink(frame)
              let mine = ++asked
              let row = frame.bundles?.find((b) => b.paymentAccount)
              ownedSpace(dir, person, eid).then(async (space) =>
                space && row
                  ? await host.paymentRead(
                    env,
                    dir,
                    {
                      ...space,
                      ...row.paymentAccount as Partial<typeof space>,
                    },
                    part,
                    person,
                    row.donations as Donations | null,
                  )
                  : []
              ).then(
                (bundles) => mine == asked && sink({ bundles, reset: true }),
                (error) => mine == asked && sink({ refused: error }),
              )
            })
          }
          if (line != UPDATE_WAITING && personLine(line)) {
            return personal(sink)
          }
          if (once(line)) {
            let closed = false
            readOnce(line).then(
              (bundles) => closed || sink({ bundles, reset: true }),
              (error) => closed || sink({ refused: error }),
            )
            return () => {
              closed = true
            }
          }
          // The tracker knows which problems this person encountered. A repair
          // starting or finishing in the Operator store refreshes the message.
          let repairs = repairsSpace(line)
          if (repairs != undefined) {
            return rereading(
              () => repairsOf(repairs),
              (moved) => operating(repairs, line, moved),
              sink,
            )
          }
          // The person's agents, which no store holds: read again each
          // time the directory says their grants moved.
          if (line == AGENTS) {
            return rereading(
              () => host.agentsIn(env, dir, person),
              (moved) => personal(moved, GRANTS),
              sink,
            )
          }
          // What an app beside the chat is made of, read again as it moves.
          let app = makingApp(line)
          if (app != undefined) {
            return host.watchMaking(env, dir, who, app, sink)
          }
          if (line == UPDATE_WAITING) {
            return watchWaiting(
              personal,
              (seat) => (emit) =>
                operating(waitingFrom(seat).space, line, emit),
              sink,
            )
          }
          // Visits, which no store holds: read again whole each time the
          // space's apps move, the latest read the one that stands.
          let visits = visitsOf(line)
          if (visits) {
            let asked = 0
            let stop = personal((frame) => {
              if (frame.refused) return sink(frame)
              let mine = ++asked
              let latest = () => mine == asked
              visits.read().then(
                (rows) => latest() && sink({ bundles: rows, reset: true }),
                (refused) => latest() && sink({ refused }),
              )
            }, sideApps(visits.space))
            return () => {
              asked = NaN
              stop()
            }
          }
          // The Connections page, which no store answers: read again
          // whole each time the directory says it moved, as a read of the
          // person (`connectionsMoved`): the space's connections and the
          // person's, the links its apps call out through, its apps, and
          // the person's MCP servers.
          let page = pageAsked(line)
          if (page) {
            let closed = false
            let stop: (() => void) | undefined
            owning(page.space).then((seat) => {
              if (closed) return
              if (!seat) return sink({ bundles: [], reset: true })
              stop = rereading(
                () => connectionsAt(seat, page.ask),
                (moved) => personal(moved, connectionsMoved(seat.space.eid)),
                sink,
              )
            }, (error) => closed || sink({ refused: error }))
            return () => {
              closed = true
              stop?.()
            }
          }
          // An app's rows a reply's part shows (./operator-part.ts), watched
          // in that app's store with the standing the person has there; one
          // they may not read is refused as any read of it is.
          let rows = appPartAsked(line)
          if (rows) {
            let closed = false
            let stop: (() => void) | undefined
            host.inAppRows(caller, { space: rows.space, app: rows.app }).then(
              (at) => {
                if (closed) return
                stop = host.watch(
                  env,
                  [{ space: at.space, app: at.app, who: at.who }],
                  rows.query,
                  sink,
                )
              },
              (error) => closed || sink({ refused: error }),
            )
            return () => {
              closed = true
              stop?.()
            }
          }
          // What the space's Operator store answers of the person; a
          // conversation of theirs there carries where the tab is.
          let talk = talkAsked(line)
          let operator = cardsSpace(line) ?? draftsSpace(line) ??
            settingsSpace(line) ?? matchesAsked(line)?.space ??
            partsAsked(line)?.space ??
            fixesSpace(line) ?? talk?.space
          if (operator != undefined) {
            return operating(
              operator,
              line,
              sink,
              talk && ((say) => sayTab(say, true)),
            )
          }
          // Every line a tab watches is yaks.app's own page code, never a
          // customer's, so one its stores refuse is the platform's bug: filed
          // here, not left to each store to file as its own app's.
          let told = (frame: Kept) => {
            if ('refused' in frame) {
              defect(frame.refused, { ...TAGS, request: `reach watch ${line}` })
            }
            sink(frame)
          }
          let closed = false
          let stop: (() => void) | undefined
          ;(stores ??= reach()).then((members) => {
            if (!closed) stop = host.watch(env, members, line, told)
          }, (error) => {
            stores = undefined
            if (!closed) sink({ refused: error })
          })
          return () => {
            closed = true
            stop?.()
          }
        },
        tags: TAGS,
      }),
      socket,
    )
    return response
  }

  /** The object a person's page graph sockets are held in, one per person and
   * deploy (`holderOf`, facets/kernel-worker.ts `PageGraph`): the kernel signs
   * the tab in and hands its upgrade here with who it is for (`reachDoor`), and
   * the object answers the 101 and holds the socket and every socket it opens on
   * for the tab's life. On code older than the kernel's it declines (`OLDER`).
   * Only the kernel reaches it. */
  let pageGraph = (env: E) => ({
    fetch: (req: Request): Promise<Response> => {
      let said = req.headers.get(WHO)
      let who = said ? JSON.parse(decodeURIComponent(said)) as Who : nobody
      if (!who.person || !upgrading(req)) return Promise.resolve(signIn())
      let mine = versionOf(env.CF_VERSION_METADATA)
      if (newer(callerVersion(req.headers), mine)) {
        return Promise.resolve(new Response(null, { status: OLDER }))
      }
      try {
        return Promise.resolve(
          socketFor(req, env, host.directoryAt(env), who, who.person),
        )
      } catch (e) {
        return Promise.resolve(refused(e))
      }
    },
  })

  return pageGraph
}
