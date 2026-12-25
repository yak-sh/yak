// A space's tracker as its host reaches it: the published app_errors tool reads
// and marks occurrences under the space authority the host already checked. Bug
// mail marks remain separate. The host lends its request tally and its failure
// reporter.
import { type Built, line, sub } from '@yaks/query'
import type { Bundle } from '@yaks/graph'
import { sign } from '@yaks/tracker/ticket'
import { platform } from '@yaks/tracker/remote'
import { metBy } from '@yaks/tracker/met'
import { repairMessages } from './app-recovery.ts'
import { reportId } from '@yaks/tracker/app-hit'

type Space = { eid: string; slug: string; trashed?: unknown }
type App = { eid: string }
/** Whom a ticket is signed for. */
type Who = { person: string | null; role?: string | null }

/** What a host lends: its request's tally of store trips (@yaks/workerd/hops)
 * and its reporter of failures (@yaks/workerd/defects). */
export type Lent = {
  /** a read asked twice is asked once, until the request writes that store */
  recall: <T>(
    store: string,
    key: string,
    read: () => Promise<T>,
  ) => Promise<T>
  writing: <T>(store: string, send: () => Promise<T>) => Promise<T>
  elapsed: <T>(
    name: string,
    work: () => Promise<T>,
    what?: string,
  ) => Promise<T>
  caught: (error: unknown, tags: Record<string, string>) => void
}

/** The bindings a space's tracker is reached through. */
export type Tracking = {
  TRACKER?: { fetch: (request: Request) => Promise<Response> }
  TRACKER_SECRET?: string
}

/** One decoded tracker request. The transport owns credentials, HTTP and its deadline. */
export type Send = (path: string, init: RequestInit) => Promise<unknown>

// A ticket to a space's tracker lives a minute. One is signed for each caller
// and kind of ask and carried for its first half: a burst of requests in a
// space signs once, not once a second, and every ticket sent has at least
// half a minute left. The ticket is kept, never the promise of it, so no
// request waits on work another request started.
let held = new Map<string, { secret: string; exp: number; token: string }>()

/** The ticket a read (or, with `ingest`, a mark) of a space's tracker
 * carries. */
export let ticket = async (
  env: Tracking,
  scope: string,
  who: Who,
  ingest = false,
): Promise<string> => {
  let secret = env.TRACKER_SECRET
  if (!secret) throw Error('tracker is unavailable')
  let access = {
    scope,
    person: who.person || 'kernel',
    admin: true,
    ...ingest ? { ingest: true } : {},
  }
  let key = JSON.stringify(access)
  let now = Math.floor(Date.now() / 1000)
  let had = held.get(key)
  if (had?.secret == secret && had.exp - now > 30) return had.token
  let exp = now + 60
  let token = await sign({ ...access, exp }, secret)
  if (held.size > 1000) held.clear()
  held.set(key, { secret, exp, token })
  return token
}

// A space's tracker is a Durable Object behind the tracker Worker, which sends
// a call again while the runtime moves the object (@yaks/durable-object
// `retried`, whose pauses add up to 22.6 seconds), as each deploy does: a move
// holds or refuses calls for ten to twenty seconds. The deadline outlasts that
// and cuts off only a tracker that stopped answering, well inside the minute
// after which a request that has not answered is a defect (defects.ts
// `watched`).
let DEADLINE = 30_000

// A path as a person reads it; one that is not percent-encoded stays as sent.
let readable = (path: string) => {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

// A tracker's scope: a space's own, by its eid, or the platform's.
type Scope = { eid: string; slug: string }
let PLATFORM: Scope = { eid: platform, slug: platform }

// What is read of each occurrence: what tells breaks apart and whose they are
// (unseen.ts `same`), what a line says of one (`line`), and whether it was
// told (`offered`). Read whole, 100 a page, a busy space's rider and listing
// were several sequential asks of rows mostly stack frames and tags nobody
// reads (T-5305, as app_list's count was in T-5698).
let LINE = [
  'during.app',
  'error.at',
  'error.hits',
  'error.version',
  'error.tags',
  'error.message',
  'exception.type',
  'exception.value',
  'exception.stack',
  'content.body',
  'doc.title',
  'notified',
]

/** A space's tracker, read and marked through what the host lends. */
export type SpaceTracker = ReturnType<typeof spaceTracker>

export let spaceTracker = (lent: Lent): {
  errorsIn: (
    env: Tracking,
    space: Space,
    who: Who,
    send?: Send,
  ) => {
    read: (all: boolean) => Promise<Bundle[]>
    starting: (hex: string) => Promise<Bundle[]>
  }
  errorsAt: (
    env: Tracking,
    space: Space,
    app: App,
    who: Who,
    send?: Send,
  ) => {
    read: (all: boolean) => Promise<Bundle[]>
    mark: (
      rows: Bundle[],
      mark: 'notified' | 'archived',
      fixed?: Set<string>,
    ) => Promise<number>
  }
  /** what `person` met lately (@yaks/tracker/met): on the platform's own pages
   * and doors, and in `space` when one is named, newest first */
  metIn: (
    env: Tracking,
    person: string,
    space: Space | null,
    send?: Send,
  ) => Promise<Bundle[]>
  repairStatus: (
    env: Tracking,
    space: Space,
    who: Who,
    underway: (ids: string[]) => Promise<string[]>,
    app?: string,
    report?: { reportKey: string; index: number },
  ) => Promise<Map<string, string>>
} => {
  // The space's tracker is a store like any other to the request's tally
  // (@yaks/workerd/hops): a read asked twice is asked once, until this request writes
  // there, so a read begun early (./app-breaks.ts `foresee`) answers a later one.
  let request = (
    env: Tracking,
    space: Scope,
    who: Who,
    path: string,
    init: RequestInit = {},
    send: Send = (path, init) => sent(env, space, who, path, init),
  ) => {
    let store = `tracker ${space.eid}`
    let run = () => send(path, init)
    return init.method == 'POST'
      ? lent.writing(store, run)
      : lent.recall(store, path, run)
  }

  let sent = async (
    env: Tracking,
    space: Scope,
    who: Who,
    path: string,
    init: RequestInit,
  ): Promise<unknown> => {
    if (!env.TRACKER) throw Error('tracker is unavailable')
    let token = await ticket(env, space.eid, who, init.method == 'POST')
    let url = new URL(`https://tracker.internal${path}`)
    url.searchParams.set('scope', space.eid)
    let tracker = env.TRACKER
    // Named on the request's Server-Timing as `tracker_wait` (@yaks/workerd/timing),
    // with the space and path it asked, so a slow one says whose tracker.
    let what = `${space.slug} ${readable(path)}`.slice(0, 120)
    let response = await lent.elapsed('tracker_wait', () =>
      tracker.fetch(
        new Request(url, {
          ...init,
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
          },
          signal: AbortSignal.timeout(DEADLINE),
        }),
      ), what)
    if (!response.ok) {
      throw Error(`tracker refused app errors (${response.status})`)
    }
    return response.json()
  }

  // The open occurrences a filter names: the properties a line reads, a page of
  // 1000, which is every open occurrence of a busy space in one ask, or `whole`,
  // a page of 100 at a time.
  let opened = async (
    env: Tracking,
    space: Space,
    who: Who,
    filter: Built,
    all: boolean,
    send?: Send,
    whole = false,
  ): Promise<Bundle[]> => {
    let rows: Bundle[] = [], after = ''
    let seen = all ? line`` : line`!notified`
    let size = whole ? 100 : 1000
    let shape = whole ? line`*` : line`.fields=${LINE}`
    for (;;) {
      let past = after ? line` .after=${after}` : line``
      let query = line`.error ${sub(filter)} !archived ${sub(seen)} ${
        sub(shape)
      } .order=entity.eid .limit=${size}${sub(past)}`
      let page = await request(
        env,
        space,
        who,
        `/query?q=${encodeURIComponent(query)}`,
        undefined,
        send,
      ) as Bundle[]
      rows.push(...page)
      if (page.length < size) return rows
      let next = page.at(-1)!.entity.eid
      if (next == after) throw Error('tracker repeated an app error page')
      after = next
    }
  }

  /** Every app's open occurrences in a space, in one read of the space's
   * tracker: what a listing, a count or a reply needs without waking any app's
   * store. */
  let errorsIn = (
    env: Tracking,
    space: Space,
    who: Who,
    send?: Send,
  ): {
    read: (all: boolean) => Promise<Bundle[]>
    starting: (hex: string) => Promise<Bundle[]>
  } => ({
    read: (all: boolean) =>
      opened(env, space, who, line`.during.app`, all, send),
    // The open occurrences whose eid starts with this hex (a handle without its
    // `#`, or a whole eid), seen or not, whole: the tracker's eid index finds
    // them, so naming one never reads the rest of the space's errors.
    starting: (hex: string) =>
      opened(
        env,
        space,
        who,
        line`.during.app .entity.eid~=${hex}`,
        true,
        send,
        true,
      ),
  })

  let errorsAt = (
    env: Tracking,
    space: Space,
    app: App,
    who: Who,
    send?: Send,
  ): {
    read: (all: boolean) => Promise<Bundle[]>
    mark: (
      rows: Bundle[],
      mark: 'notified' | 'archived',
      fixed?: Set<string>,
    ) => Promise<number>
  } => ({
    read: (all: boolean) =>
      opened(env, space, who, line`.during.app=${app.eid}`, all, send),
    // How many occurrences the tracker says it marked, which is all a caller
    // may report: never the count it asked for.
    mark: async (
      rows: Bundle[],
      mark: 'notified' | 'archived',
      fixed?: Set<string>,
    ) => {
      let marked = 0
      for (let at = 0; at < rows.length; at += 100) {
        let eids = rows.slice(at, at + 100).map((row) => row.entity.eid)
        let said = await request(env, space, who, '/app-errors', {
          method: 'POST',
          body: JSON.stringify({
            app: app.eid,
            eids,
            mark,
            fixed: fixed?.size
              ? eids.filter((eid) => fixed.has(eid))
              : undefined,
          }),
        }, send) as { marked?: unknown }
        if (typeof said?.marked != 'number') {
          throw Error('tracker did not say what it marked')
        }
        marked += said.marked
      }
      return marked
    },
  })

  /** What `person` met lately (@yaks/tracker/met): on the platform's own pages
   * and doors, and in `space` when one is named, newest first. Support and the
   * person's agent read it instead of asking them what they pressed or saw. */
  let metIn = async (
    env: Tracking,
    person: string,
    space: Space | null,
    send?: Send,
  ): Promise<Bundle[]> => {
    let who: Who = { person, role: null }
    let ask = (scope: Scope) =>
      request(
        env,
        scope,
        who,
        `/query?q=${encodeURIComponent(metBy(person))}`,
        undefined,
        send,
      ) as Promise<Bundle[]>
    let rows = (await Promise.all([
      ask(PLATFORM),
      ...space ? [ask(space)] : [],
    ])).flat()
    let at = (b: Bundle) => String((b.error as { at?: string })?.at ?? '')
    return rows.sort((a, b) => at(b).localeCompare(at(a))).slice(0, 12)
  }

  /** Only recent reports from this viewer. Send the page just the sentence.
   * `underway` says which of these reports are being repaired now. */
  let repairStatus = async (
    env: Tracking,
    space: Space,
    who: Who,
    underway: (ids: string[]) => Promise<string[]>,
    app?: string,
    report?: { reportKey: string; index: number },
  ): Promise<Map<string, string>> => {
    if (!who.person || space.trashed) return new Map()
    let which = app ? line` .during.app=${app}` : line` .during.app`
    let exact = app && report
      ? line` .entity.eid=${reportId(app, report.reportKey, report.index)}`
      : line``
    let fields = [...LINE, 'archived.at', 'archived.reason']
    let query = line`.reached.person=${who.person} .error.at>=1-day-ago${
      sub(which)
    }${sub(exact)} .fields=${fields} .order=-error.at .limit=${app ? 1 : 100}`
    try {
      let recent = await request(
        env,
        space,
        who,
        `/query?q=${encodeURIComponent(query)}`,
      ) as Bundle[]
      return await repairMessages(space.eid, recent, underway)
    } catch (error) {
      lent.caught(error, {
        request: 'read app repair status',
        space: space.slug,
      })
      return new Map()
    }
  }

  return { errorsIn, errorsAt, metIn, repairStatus }
}
