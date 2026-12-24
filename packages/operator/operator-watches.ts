import { type Bundle, composed, type Graph, type Plugin } from '@yaks/graph'
import { line } from '@yaks/query'
import { type Occurrence, occurrenceOf, type Wake, watchOf } from '@yaks/wake'
import { type Give, together } from './operator-given.ts'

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

export let titledWatch = (
  title: unknown,
): { doc: { title: string } } | { doc?: undefined } =>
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

// Each conversation and authority gets its own digest.
let batchOf = ({ operator_watch: w, heard }: Firing) =>
  JSON.stringify([w.person, w.target ?? '', !!heard])

let digestLine = (event: Firing) => {
  let text = `${event.doc.title} ${event.doc.body}`.replace(/\s+/g, ' ').trim()
  let summary = text.length > 1_200 ? text.slice(0, 1_199) + '…' : text
  return `- ${summary} [Watch firing](#${event.entity.eid})`
}

/** Give the conversation a firing is for its words, with every other firing
 * that waits for the same one (the `operator_watch_tell` effect). */
export let tellWatch = async (
  g: Pick<Graph, 'read' | 'get'>,
  eid: string,
  give: Give,
) => {
  let [row] = await g.get([eid]) as Firing[]
  if (!row?.operator_watch || !row.occurrence) return
  let { person } = row.operator_watch
  let mine = batchOf(row)
  await together(
    'operator_watch',
    'operator-watch-batch',
    async () =>
      (await g.read(
        line`.operator_watch.person=${person}&!operator_watch.input&!completed&.order=entity.eid&*`,
      ) as Firing[]).filter((b) => batchOf(b) == mine),
    ([first, ...more], id, links) =>
      give(
        {
          person,
          channel: 'subscription',
          about: first.occurrence.wake,
          ...first.operator_watch.target
            ? { resume: first.operator_watch.target }
            : {},
        },
        [first, ...more].map(digestLine).join('\n'),
        { entity: { eid: id }, ...first.heard ? { heard: {} } : {} },
        links,
      ),
  )
}
