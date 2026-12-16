import {
  type Bundle,
  composed,
  derivedEid,
  type Graph,
  type Plugin,
} from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { inputOf } from '@yaks/session'
import { line } from '@yaks/query'
import { type Occurrence, occurrenceOf, type Wake, watchOf } from '@yaks/wake'

type Watch = { person: string; target?: string; input?: string }
type Firing = Bundle & {
  operator_watch: Watch
  occurrence: Occurrence
  doc: { title: string; body: string }
}

/** What a batch of a watch's changes is called: the same for every one, so
 * it names none of them. */
export let WATCHED = 'Watch changes'

/** The label a person sees is separate from the instructions a wake runs. */
export let watchTitle = {
  type: 'string',
  description:
    'Name the work in Watching. Address the reader as “you” or name nobody.',
}

export let titledWatch = (title: unknown) =>
  typeof title == 'string' && title.trim()
    ? { doc: { title: title.trim() } }
    : {}

/** Tell local watches about commits beyond the scheduler's own. The graph
 * emits stamps separately from the changes they describe. */
export let ownCommits = (stirred: (changes: Bundle[]) => void): Plugin => ({
  name: 'yak/subscriptions',
  hooks: {
    effect: (bundles) => {
      let changes = composed(bundles)
      if (changes.some((b) => !b.wake && !b.operator_watch)) stirred(changes)
      return bundles
    },
  },
})

/** Keep the firing and its changes before the watch can look again. A refused
 * query can leave work unfinished even if the watch normally only records. */
export let watchRecords = (
  row: Bundle,
  at: string,
  changes?: string,
  refused = false,
): Bundle[] => {
  let watch = watchOf(row)
  let wake = row.wake as Wake
  if (!watch || !wake.for || !changes || row.call || wake.brief) return []
  let source = row.entity.eid
  let heading = watch.tool
    ? `${watch.tool} ${
      JSON.stringify(watch.args ?? {})
    } answers differently now.\n`
    : ''
  return [{
    entity: { eid: occurrenceOf(source, at) },
    occurrence: { wake: source, at },
    operator_watch: {
      person: wake.for,
      ...wake.target ? { target: wake.target } : {},
    },
    doc: {
      title: wake.note ?? 'Watched query changed',
      body: heading + changes,
    },
    ...(watch.record_only || !wake.note) && !refused ? { completed: {} } : {},
    ...row.heard ? { heard: {} } : {},
  }]
}

/** Each conversation and authority gets its own digest. */
export let watchBatches = (events: Firing[]) =>
  Map.groupBy(
    events,
    ({ operator_watch: w, heard }) =>
      JSON.stringify([w.person, w.target ?? '', !!heard]),
  )

let digestLine = (event: Firing) => {
  let text = `${event.doc.title} ${event.doc.body}`.replace(/\s+/g, ' ').trim()
  let summary = text.length > 1_200 ? text.slice(0, 1_199) + '…' : text
  return `- ${summary} [Watch firing](#${event.entity.eid})`
}

let batch = (space: string, events: Firing[]): Bundle[] => {
  let first = events[0]
  let id = derivedEid(
    'operator-watch-batch|' + events.map((e) => e.entity.eid).join('|'),
  )
  return [
    {
      entity: { eid: id },
      operator_request: {
        space,
        person: first.operator_watch.person,
        channel: 'subscription',
        about: first.occurrence.wake,
        ...first.operator_watch.target
          ? { resume: first.operator_watch.target }
          : {},
      },
      doc: { title: WATCHED, body: events.map(digestLine).join('\n') },
      ...first.heard ? { heard: {} } : {},
    },
    ...events.map((event) => ({
      entity: event.entity,
      operator_watch: { input: inputOf(id) },
      $was: { operator_watch: { input: token(undefined) } },
    })),
  ]
}

/** Commit each request with the links from all its firings. A competing
 * drain that won the same events settles them for both callers. */
export let deliverWatches = async (
  g: Pick<Graph, 'read' | 'apply'>,
  space: () => string | undefined | Promise<string | undefined>,
) => {
  let pending = (await g.read(
    '.operator_watch&!operator_watch.input&!completed&.order=entity.eid&*',
  )) as Firing[]
  if (!pending.length) return
  let id = await space()
  if (!id) throw new Error('This Operator store holds no space')
  for (let events of watchBatches(pending).values()) {
    while (events.length) {
      try {
        await g.apply(batch(id, events), { trusted: true })
        break
      } catch (error) {
        if (!(error instanceof Stale) || error.comp != 'operator_watch') {
          throw error
        }
        let ids = events.map((event) => event.entity.eid)
        events = (await g.read(
          line`.entity.eid=${ids}&.operator_watch&!operator_watch.input&!completed&.order=entity.eid&*`,
        )) as Firing[]
      }
    }
  }
}
