import type { Bundle, Comp, Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { type Occurrence, type Wake, watchOf } from '@yaks/wake'
import { derivedEid } from '@yaks/graph/identity'
import type { Tool } from '@yaks/session'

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

export type ActivityItem = {
  id: string
  title: string
  at?: string
  state?: string
  detail?: string
  open?: string
}

export type Activity = { watching: ActivityItem[]; activity: ActivityItem[] }

let comp = (b: Bundle, name: string) => (b[name] ?? {}) as Comp
let text = (v: unknown) => typeof v == 'string' && v ? v : undefined
let title = (b: Bundle, fallback: string) =>
  text(comp(b, 'doc').title) ?? fallback
let item = (
  b: Bundle,
  title: string,
  extra: Omit<ActivityItem, 'id' | 'title'>,
) => ({ id: b.entity.eid, title, ...extra })

let watching = (row: Bundle) => {
  let wake = row.wake as Wake
  let watch = watchOf(row)
  return item(
    row,
    wake.note || watch?.tool || (watch ? 'Query watch' : 'Scheduled work'),
    {
      at: wake.at ?? undefined,
      state: watch
        ? watch.record_only ? 'Record changes' : 'Act on changes'
        : 'Scheduled',
      detail:
        [watch?.query, wake.every, wake.brief].filter(Boolean).join('\n') ||
        undefined,
    },
  )
}

let occurrence = (row: Bundle, outcome?: Bundle) => {
  let run = row.occurrence as Occurrence
  return item(
    row,
    title(row, row.operator_watch ? 'Watch change' : 'Scheduled work'),
    {
      at: run.at,
      state: row.failed
        ? 'Failed'
        : row.operator_watch
        ? row.completed ? 'Recorded' : 'Delivered'
        : row.completed
        ? 'Finished'
        : 'Working',
      detail: text(comp(row, 'doc').body) ??
        (outcome && text(comp(outcome, 'content').body)) ?? run.error ??
        undefined,
      open: text(comp(row, 'operator_watch').input) ??
        (row.session ? row.entity.eid : undefined),
    },
  )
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
    ...deliveries.map((row) =>
      item(row, 'Helper report', {
        at: text(comp(row, 'created').at),
        state: comp(row, 'delivery').outcome == 'failed'
          ? 'Failed'
          : 'Reported',
        detail: text(comp(row, 'content').body),
        open: text(comp(row, 'delivery').child),
      })
    ),
    ...requests.map((row) => {
      let answer = answered.get(row.entity.eid)
      return item(row, title(row, 'Operator request'), {
        at: text(comp(row, 'created').at),
        state: row.failed || answer?.failed
          ? 'Failed'
          : answer
          ? 'Answered'
          : 'Received',
        detail: answer && text(comp(answer, 'operator_answer').text),
        open: text(comp(row, 'operator_request').session),
      })
    }),
  ].sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '')).slice(0, 16)
  return {
    watching: [
      ...waits.map((row) => {
        let on = comp(row, 'provisional').resume_on
        let state = on == 'funds'
          ? 'Waiting for funds'
          : on == 'machine'
          ? 'Waiting for the machine'
          : 'Waiting for a provider'
        return item(row, state, { open: text(comp(row, 'entry').session) })
      }),
      ...watches.map(watching),
    ],
    activity,
  }
}
