/** A live shared work queue for an app's graph. @module */
import { type Clock, system } from '@yaks/fp'
import { mint } from '@yaks/graph/mint'
import {
  Body,
  Button,
  Card,
  Empty,
  Notice,
  Rows,
  State,
  Time,
} from '@yaks/ui/parts'
import { type Drafts, type FieldSpec, type Front, useRows } from '@yaks/ux'
import { createElement as h, type JSX, useEffect, useState } from 'react'
import {
  type Apply,
  error,
  input,
  QueueForm,
  type QueueFormProps,
  text,
} from './queue-form.ts'
import {
  type Entry,
  History,
  nameOf,
  type SourceLink,
} from './queue-history.ts'
import {
  attempt,
  type ClaimAction,
  claimWork,
  eidOf,
  evidence,
  finished,
  historyQuery,
  holder,
  note,
  type Outcome,
  type Task,
  task,
  tasksQuery,
} from './work.ts'

export type { SourceLink }

/** The app supplies its live store, accepted writes, drafts and signed-in actor. */
export type WorkQueueProps = {
  app: Pick<Front, 'watch'>
  apply: Apply
  drafts: Drafts
  /** One stable draft namespace per queue page. */
  place: string
  /** A signed-in actor who can write. Omit for a read-only view. */
  actor?: string | null
  sourceLink?: SourceLink
  clock?: Clock
}

type Action = { label: string; act: ClaimAction }

let newFields: FieldSpec[] = [
  input('title', 'Title'),
  input('body', 'Details', 'lines', false),
]
let noteField = (label: string): FieldSpec[] => [input('body', label, 'lines')]
let sourceField = (required = true): FieldSpec => ({
  ...input('source', 'Source record ID', 'text', required),
  hint: 'Use the ID of a source already in this app.',
})
let outcomes: Outcome[] = ['found', 'partial', 'negative', 'blocked']
let attemptFields: FieldSpec[] = [
  input('title', 'Title'),
  input('scope', 'Where or what you checked'),
  input('query', 'Search or procedure', 'lines'),
  { ...input('outcome', 'Outcome', 'choice'), options: outcomes },
  input('body', 'What happened', 'lines'),
  sourceField(false),
  input('next', 'Next step', 'lines', false),
]
let evidenceFields: FieldSpec[] = [
  input('title', 'Title'),
  input('body', 'Finding', 'lines'),
  sourceField(),
  input('locator', 'Location in the source', 'text', false),
]

let fold = (form: QueueFormProps): JSX.Element =>
  h('details', {}, h('summary', {}, form.label), h(QueueForm, form))

let status = (row: Task, now: number): string => {
  if (row.cancelled || row.task.status == 'cancelled') return 'Cancelled'
  if (finished(row)) return 'Done'
  let held = holder(row.claim, now)
  return held ? `Claimed by ${nameOf(held)}` : 'Available'
}

let nextExpiry = (rows: Task[], now: number) =>
  rows.reduce((next, r) => {
    let until = Date.parse(r.claim?.until ?? '')
    return until > now ? Math.min(next, until) : next
  }, Infinity)

let useNow = (rows: Task[], clock: Clock): number => {
  let [now, set] = useState(clock.now)
  useEffect(() => {
    let next = nextExpiry(rows, now)
    if (next == Infinity) return
    let delay = Math.max(0, next - clock.now())
    return clock.after(Math.min(delay, 2_147_483_647), () => set(clock.now()))
  }, [clock, rows, now])
  return now
}

type DetailProps = WorkQueueProps & { row: Task; now: number }

let Detail = (
  { app, apply, drafts, place, actor, sourceLink, clock = system, row, now }:
    DetailProps,
): JSX.Element => {
  let id = row.entity.eid
  let rows = useRows(app, historyQuery(id)) as Entry[]
  let [message, report] = useState<string>()
  let [busy, setBusy] = useState(false)
  let held = holder(row.claim, now)
  let mine = !row.claim?.session && !!actor && eidOf(held) == actor
  let claimable = !!actor && !finished(row)
  let actions: Action[] = !claimable
    ? []
    : mine
    ? [{ label: 'Renew', act: 'renew' }, { label: 'Release', act: 'release' }, {
      label: 'Finish',
      act: 'finish',
    }]
    : !held
    ? [{ label: 'Claim task', act: 'take' }]
    : []
  let send = async (act: ClaimAction) => {
    if (busy || !actor) return
    report(undefined)
    setBusy(true)
    try {
      await apply(claimWork(row, actor, act, clock.now(), { token: mint() }))
    } catch (err) {
      report(error(err))
    } finally {
      setBusy(false)
    }
  }
  let form = (
    key: string,
    spec: Omit<QueueFormProps, 'at' | 'drafts' | 'apply'>,
  ) => fold({ at: `${place}:${id}:${key}`, drafts, apply, ...spec })
  let title = String(row.doc?.title ?? 'Untitled task')
  return h(
    Card,
    { 'aria-label': title },
    h(Card.Head, {}, h(Card.Title, {}, title)),
    h(
      Body,
      {},
      row.doc?.body ? h('p', {}, String(row.doc.body)) : null,
      h(
        'p',
        {},
        h(State, {}, status(row, now)),
        held && row.claim?.until
          ? [' · Expires ', h(Time, { at: row.claim.until })]
          : null,
      ),
      actions.length
        ? h(
          Card.Actions,
          {},
          actions.map(({ label, act }) =>
            h(Button, {
              key: act,
              type: 'button',
              disabled: busy,
              onClick: () => void send(act),
            }, label)
          ),
        )
        : null,
      message ? h(Notice, { mod: 'negative', role: 'alert' }, message) : null,
      claimable && mine
        ? form('handoff', {
          label: 'Hand off task',
          fields: noteField('Handoff and next step'),
          write: (v) =>
            claimWork(row, actor!, 'handoff', clock.now(), {
              body: text(v, 'body'),
            }),
        })
        : null,
      actor
        ? h(
          'div',
          {},
          form('attempt', {
            label: 'Log attempt',
            fields: attemptFields,
            write: (v) => [attempt(id, text(v, 'title'), text(v, 'body'), {
              scope: text(v, 'scope'),
              query: text(v, 'query'),
              outcome: text(v, 'outcome') as Outcome,
              source: text(v, 'source') || undefined,
              next: text(v, 'next') || undefined,
            })],
          }),
          form('evidence', {
            label: 'Add evidence',
            fields: evidenceFields,
            write: (
              v,
            ) => [
              evidence(
                id,
                text(v, 'source'),
                text(v, 'title'),
                text(v, 'body'),
                text(v, 'locator') || undefined,
              ),
            ],
          }),
          form('question', {
            label: 'Ask question',
            fields: noteField('Question'),
            write: (v) => [note(id, 'question', text(v, 'body'))],
          }),
          form('comment', {
            label: 'Add comment',
            fields: noteField('Comment'),
            write: (v) => [note(id, 'comment', text(v, 'body'))],
          }),
        )
        : null,
      h('h3', {}, 'Task history'),
      h(History, {
        app,
        rows,
        task: id,
        place,
        sourceLink,
        form: actor ? { drafts, apply } : undefined,
      }),
    ),
  )
}

let priority = (b: Task) => Number(b.filed?.priority ?? Infinity)

/** Claim work and record the history that another collaborator can resume. */
export let WorkQueue = (props: WorkQueueProps): JSX.Element => {
  let rows = useRows(props.app, tasksQuery) as Task[]
  let [selected, select] = useState<string>()
  let now = useNow(rows, props.clock ?? system)
  let item = rows.find((r) => r.entity.eid == selected)
  let ordered = [...rows].sort((a, b) =>
    Number(finished(a)) - Number(finished(b)) ||
    priority(a) - priority(b) ||
    String(a.doc?.title ?? '').localeCompare(String(b.doc?.title ?? ''))
  )
  return h(
    'section',
    { 'aria-label': 'Work queue' },
    h(
      Card,
      {},
      h(Card.Head, {}, h(Card.Title, {}, 'Work queue')),
      props.actor
        ? fold({
          ...props,
          at: `${props.place}:new`,
          label: 'Add task',
          fields: newFields,
          write: (v) => [task(text(v, 'title'), text(v, 'body') || undefined)],
        })
        : null,
      rows.length
        ? h(
          Rows,
          { mod: 'ruled' },
          ordered.map((row) =>
            h(
              Rows.Item,
              { key: row.entity.eid },
              h(
                Rows.Main,
                {},
                h(
                  Rows.Name,
                  {},
                  h(Button, {
                    type: 'button',
                    mod: 'quiet',
                    'aria-expanded': row == item,
                    onClick: () =>
                      select(row == item ? undefined : row.entity.eid),
                  }, String(row.doc?.title ?? 'Untitled task')),
                ),
                h(Rows.Meta, {}, h(State, {}, status(row, now))),
              ),
              row == item ? h(Detail, { ...props, row, now }) : null,
            )
          ),
        )
        : h(Empty, {}, 'No tasks yet.'),
    ),
  )
}
