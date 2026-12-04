import type { Bundle, Comp, Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { type Occurrence, type Wake, watchOf } from '@yaks/wake'
import { derivedEid } from '@yaks/graph/identity'
import type { Tool } from '@yaks/session'
import { summary } from './dashboard.ts'
import type { Standing } from './work-standing.ts'

/** The full record behind a source link in a standing brief or watch input. */
export let activitySource = (g: Pick<Graph, 'get'>): Tool => ({
  name: 'activity_read',
  readOnly: true,
  description:
    'Read the source named by a standing brief or a watch firing link, including the full recorded report or changes.',
  parameters: {
    type: 'object',
    properties: { id: { type: 'string' } },
    required: ['id'],
  },
  run: async ({ id }) => {
    let [source] = typeof id == 'string'
      ? await g.get([id.replace(/^#/, '')], [
        'doc',
        'content',
        'entry',
        'delivery',
        'occurrence',
        'operator_watch',
        'goal',
        'decision',
        'session',
      ])
      : []
    return source ? JSON.stringify(source) : 'No visible source has that id.'
  },
})

/** A piece of the Operator's work as its list draws it: what it says in a
 * line (its report's first sentence, or its name while it has none), what it
 * was about when that is something else (the request, the watch), how it
 * stands, when, its whole report, and the conversation it opens. */
export type ActivityItem = {
  id: string
  title: string
  about?: string
  at?: string
  standing: Standing
  detail?: string
  open?: string
}

export type Activity = { watching: ActivityItem[]; activity: ActivityItem[] }

let comp = (b: Bundle, name: string) => (b[name] ?? {}) as Comp
let text = (v: unknown) => typeof v == 'string' && v ? v : undefined

/**
 * What an item says, in a line, and what it was about: with a report, the
 * report's first sentence, and its `label` (a request's words, a watch's
 * name) beside it; without one, the label, or `none` when it has none.
 *
 * ```ts
 * import { told } from '@yaks/platform/operator-activity'
 * import { assertEquals } from '@std/assert'
 * assertEquals(told('Answer to your question', 'Request', 'The explainer is live. More.'),
 *   { title: 'The explainer is live.', about: 'Answer to your question' })
 * assertEquals(told(undefined, 'A helper reported', 'Found it.'), { title: 'Found it.' })
 * assertEquals(told('Fix the save', 'Request'), { title: 'Fix the save' })
 * assertEquals(told(undefined, 'Scheduled work'), { title: 'Scheduled work' })
 * ```
 */
export let told = (
  label: string | undefined,
  none: string,
  detail?: string,
): { title: string; about?: string } => {
  // the whole first sentence: its row cuts it short where it runs past, and
  // a cut inside a link would show the link's marks
  let said = detail && summary(detail, Infinity)
  return said
    ? { title: said, ...label && label != said ? { about: label } : {} }
    : { title: label ?? none }
}

let item = (
  b: Bundle,
  extra: Omit<ActivityItem, 'id'>,
): ActivityItem => ({ id: b.entity.eid, ...extra })

let code = (v?: string | null) => v ? '`' + v + '`' : undefined

let watching = (row: Bundle) => {
  let wake = row.wake as Wake
  let watch = watchOf(row)
  return item(row, {
    title: wake.note || watch?.tool ||
      (watch ? 'Watching for changes' : 'Scheduled work'),
    at: wake.at ?? undefined,
    standing: 'waiting',
    detail: [
      wake.brief,
      watch &&
      (watch.record_only ? 'Records each change.' : 'Acts on each change.'),
      code(watch?.query),
      wake.every && `Every ${code(wake.every)}`,
    ].filter(Boolean).join('\n\n') || undefined,
  })
}

let occurrence = (row: Bundle, outcome?: Bundle) => {
  let run = row.occurrence as Occurrence
  let detail = text(comp(row, 'doc').body) ??
    (outcome && text(comp(outcome, 'content').body)) ?? run.error ??
    undefined
  return item(row, {
    ...told(
      text(comp(row, 'doc').title),
      row.operator_watch ? 'A watch saw a change' : 'Scheduled work',
      detail,
    ),
    at: run.at,
    standing: row.failed ? 'failed' : row.completed ? 'done' : 'running',
    detail,
    open: text(comp(row, 'operator_watch').input) ??
      (row.session ? row.entity.eid : undefined),
  })
}

/** The Operator's work as the person who owns it reads it. Each item opens
 * its outcome or keeps the text of its own receipt. */
export let operatorActivity = async (
  g: Pick<Graph, 'read' | 'get'>,
  person: string,
): Promise<Activity> => {
  let [watches, runs, deliveries, requests, waits] = await Promise.all([
    g.read(
      line`.wake.for=${person}&(.wake.at|.watch)&.order=wake.at&.limit=16&*`,
    ),
    g.read(
      line`.occurrence&(.operator_watch.person=${person}|.operator_session.person=${person})&.order=-occurrence.at&.limit=12&*`,
    ),
    g.read(
      line`.delivery&.entry.session.operator_session.person=${person}&.order=-created.at&.limit=12&.fields=delivery,created.at,content.body`,
    ),
    g.read(
      line`.operator_request.person=${person}&.operator_request.channel=machine,subscription,wake,error,fixed,letter,texted,decision&.order=-created.at&.limit=12&.fields=operator_request,doc,created.at,failed`,
    ),
    g.read(
      line`.entry.session.operator_session.person=${person}&.ask&.provisional&.order=-created.at&.limit=16&.fields=entry.session,provisional,interrupted.code,created.at`,
    ),
  ])
  let ids = requests.map((b) => b.entity.eid)
  let sessions = runs.filter((b) => b.session).map((b) => b.entity.eid)
  let [answers, outputs] = await Promise.all([
    ids.length
      ? g.read(
        line`.operator_answer.request=${ids}&.fields=operator_answer,failed`,
      )
      : [],
    sessions.length
      ? g.get(sessions.map((id) => derivedEid('operator-work-outcome|' + id)), [
        'entry',
        'content',
      ])
      : [],
  ])
  let answered = new Map(
    answers.map((b) => [comp(b, 'operator_answer').request, b]),
  )
  let outcome = new Map(outputs.map((b) => [comp(b, 'entry').session, b]))
  let activity = [
    ...runs.map((row) => occurrence(row, outcome.get(row.entity.eid))),
    ...deliveries.map((row) => {
      let failed = comp(row, 'delivery').outcome == 'failed'
      let detail = text(comp(row, 'content').body)
      return item(row, {
        ...told(
          undefined,
          failed ? 'A helper could not finish' : 'A helper finished',
          detail,
        ),
        at: text(comp(row, 'created').at),
        standing: failed ? 'failed' : 'done',
        detail,
        open: text(comp(row, 'delivery').child),
      })
    }),
    ...requests.map((row) => {
      let answer = answered.get(row.entity.eid)
      let detail = answer && text(comp(answer, 'operator_answer').text)
      return item(row, {
        ...told(text(comp(row, 'doc').title), 'A request', detail),
        at: text(comp(row, 'created').at),
        standing: row.failed || answer?.failed
          ? 'failed'
          : answer
          ? 'done'
          : 'running',
        detail,
        open: text(comp(row, 'operator_request').session),
      })
    }),
  ].sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '')).slice(0, 16)
  return {
    watching: [
      ...waits.map((row) => {
        let on = comp(row, 'provisional').resume_on
        return item(row, {
          title: on == 'funds'
            ? 'Waiting for funds'
            : on == 'machine'
            ? 'Waiting for the machine'
            : 'Waiting for a provider',
          at: text(comp(row, 'created').at),
          standing: 'waiting',
          open: text(comp(row, 'entry').session),
        })
      }),
      ...watches.map(watching),
    ],
    activity,
  }
}
