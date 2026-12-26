// One person's private calendar: a token selects only their accepted
// registrations inside its app's store.
import { calendar, type Entry } from '@yaks/events'
import {
  type Bundle,
  type Comp,
  derivedEid,
  type Graph,
  signed,
} from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { type Built, joined, line, sub } from '@yaks/query'

/** What a store lends the feeds of the people registered in it. */
export type FeedHost = {
  graph: Graph
  /** the app the store holds */
  app: string | null
  /** the row of the app's own people a person is, by what the host proved */
  recognized: (person: string) => Promise<Bundle | undefined>
}

let fields = (row: Bundle | undefined, name: string): Comp =>
  row?.[name] as Comp ?? {}

/** A person's feed, as its row. */
export type Feed = {
  entity: { eid: string }
  feed: { person: string; token: string }
}

/** Stable per-person link, replaced only when its person asks. */
export let personalFeed = async (
  at: FeedHost,
  person: string,
  replace: boolean = false,
): Promise<Feed> => {
  let eid = derivedEid(JSON.stringify(['calendar-feed', at.app, person]))
  let [held] = await at.graph.get([eid], ['feed'])
  let token = fields(held, 'feed').token
  if (typeof token == 'string' && !replace) {
    return { entity: { eid }, feed: { person, token } }
  }
  let row = { entity: { eid }, feed: { person, token: crypto.randomUUID() } }
  try {
    await at.graph.apply(signed([{
      ...row,
      ...replace ? {} : { $was: { feed: { token: null } } },
    }], { by: at.app! }))
  } catch (error) {
    if (!(error instanceof Stale) || replace) throw error
    return personalFeed(at, person)
  }
  return row
}

// An app can retain its own older event vocabulary. Only rows with the
// calendar aspect's starts property describe entries in this feed.
let entry = (row: Bundle): row is Bundle & Entry =>
  row.event != null && typeof row.event == 'object' &&
  'starts' in row.event && typeof row.event.starts == 'string'

/** The events among `rows` as an iCalendar answer. */
export let calendarOf = (
  req: Request,
  rows: Bundle[],
  privateFeed: boolean = false,
): Response =>
  new Response(
    req.method == 'HEAD' ? null : calendar(rows.filter(entry)),
    {
      headers: {
        'content-type': 'text/calendar; charset=utf-8',
        'cache-control': privateFeed ? 'private, no-store' : 'no-cache',
        'referrer-policy': 'no-referrer',
      },
    },
  )

/** Website sign-ups have directory people; texts have platform submitters.
 * Only what the platform proved of the person joins them (`recognized`),
 * never a supplied answer. */
export let calendarScope = async (
  at: FeedHost,
  person: string,
): Promise<Built> => {
  let me = await at.recognized(person)
  let ids = [...new Set([person, ...me ? [me.entity.eid] : []])]
  let theirs = ids.map((id) => line`.registration.person=${id}`)
  return line`(.registration.submitter=${person}|${sub(joined(theirs, '|'))})`
}

/** Kernel-only token lookup; neither the token nor its person becomes a grant. */
export let calendarIn = async (
  req: Request,
  at: FeedHost,
): Promise<Response> => {
  let token = new URL(req.url).searchParams.get('token') ?? ''
  let [feed] = token
    ? await at.graph.read(line`.feed.token=${token}&.limit=1`)
    : []
  let person = fields(feed, 'feed').person
  if (typeof person != 'string') {
    return new Response('No such calendar.', {
      status: 404,
      headers: { 'cache-control': 'private, no-store' },
    })
  }
  let registrations = await at.graph.read(
    line`${
      sub(await calendarScope(at, person))
    }&.completed&!cancelled&!waitlisted`,
  )
  let ids = [
    ...new Set(
      registrations.map((row) => fields(row, 'registration').form).filter((
        id,
      ): id is string => typeof id == 'string'),
    ),
  ]
  let rows = ids.length
    ? await at.graph.get(ids, [
      'event',
      'doc',
      'created',
      'updated',
      'cancelled',
    ])
    : []
  return calendarOf(req, rows.filter((row) => !row.cancelled), true)
}
