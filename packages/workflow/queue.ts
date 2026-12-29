/** A live shared work queue for an app's graph. @module */
import { type Clock, system } from '@yaks/fp'
import { mint } from '@yaks/graph/mint'
import { token } from '@yaks/graph/sha256'
import {
  Body,
  Card,
  Field,
  Form,
  More,
  Notice,
  Rows,
  State,
  Time,
} from '@yaks/ui/parts'
import {
  Answer,
  type Drafts,
  type FieldSpec,
  type Front,
  useAnswered,
  useRows,
} from '@yaks/ux'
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
  detailsPatch,
  LookupBrief,
  type LookupDetails,
  lookupFields,
  lookupFrom,
  LookupPlan,
  LookupReport,
  sourceLink as linkToSource,
  sourceName,
} from './queue-lookup.ts'
import { LookupSubmit, type RecordUpload } from './queue-submit.ts'
import {
  ConversationLine,
  type ItemConversations,
  useConversations,
} from './queue-conversations.ts'
import { line } from '@yaks/query'
import {
  attempt,
  type ClaimAction,
  claimWork,
  eidOf,
  evidence,
  finished,
  historyQuery,
  holder,
  mayRecord,
  note,
  type Outcome,
  sourcesQuery,
  type Task,
  task,
  tasksQuery,
  type WorkSource,
  workSource,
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
  /** Open only this task when the app links directly to one. */
  taskId?: string
  /** Open the history when following a link to changes on one task. */
  openHistory?: boolean
  lookupDetails?: LookupDetails
  upload?: RecordUpload
  fileLink?: (blob: string) => string
  /** Optional Operator conversations for a compact lookup worklist. */
  conversations?: ItemConversations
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
  h(More, {}, h(More.Summary, {}, form.label), h(QueueForm, form))

let status = (row: Task, now: number): string => {
  if (row.cancelled || row.task.status == 'cancelled') return 'Cancelled'
  if (finished(row)) return 'Done'
  if (row.work_review) return 'Awaiting review'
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

type DetailProps = WorkQueueProps & {
  row: Task
  now: number
  sources: WorkSource[]
  worklist?: boolean
}

let Detail = (
  {
    app,
    apply,
    drafts,
    place,
    actor,
    sourceLink,
    clock = system,
    row,
    now,
    sources,
    lookupDetails,
    upload,
    fileLink,
    worklist,
  }: DetailProps,
): JSX.Element => {
  let id = row.entity.eid
  let rows = useRows(app, historyQuery(id)) as Entry[]
  let [message, report] = useState<string>()
  let [busy, setBusy] = useState(false)
  let held = holder(row.claim, now)
  let mine = !row.claim?.session && !!actor && eidOf(held) == actor
  let claimable = !!actor && !finished(row) && !row.work_review && !worklist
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
  let lookup = actor && sources.length && mayRecord(row, actor, now)
    ? {
      row,
      actor,
      now: clock.now,
      sources,
      details: lookupDetails,
      at: `${place}:${id}:${token(row.work_lookup) ?? 'unplanned'}`,
      apply,
      drafts,
    }
    : null
  return h(
    Card,
    {
      'aria-label': title,
      title,
      status: h(State, {}, status(row, now)),
      subtitle: held && row.claim?.until
        ? h('span', {}, 'Expires ', h(Time, { at: row.claim.until }))
        : null,
      actions: actions.length
        ? actions.map(({ label, act }) =>
          h(Card.Action, {
            key: act,
            type: 'button',
            disabled: busy,
            onClick: () => void send(act),
          }, label)
        )
        : null,
    },
    h(
      Body,
      {},
      row.doc?.body && !row.work_lookup ? h('p', {}, row.doc.body) : null,
      message ? h(Notice, { mod: 'negative', role: 'alert' }, message) : null,
      lookup && !upload && row.work_lookup
        ? h(LookupReport, { ...lookup, key: lookup.at + ':result' })
        : null,
      lookup && (!worklist || !upload)
        ? h(LookupPlan, { ...lookup, key: lookup.at + ':plan' })
        : null,
      row.doc?.body && row.work_lookup
        ? h(
          More,
          {},
          h(More.Summary, {}, 'Lead details'),
          h('p', {}, row.doc.body),
        )
        : null,
      h('h3', {}, 'Task history'),
      h(History, {
        app,
        rows,
        task: id,
        place,
        sourceLink,
        fileLink,
        form: actor && !worklist ? { drafts, apply } : undefined,
      }),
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
      actor && !worklist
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
    ),
  )
}

let priority = (b: Task) => Number(b.filed?.priority ?? Infinity)

let queueLine = ({ taskId, lookupDetails }: WorkQueueProps) =>
  tasksQuery + (lookupDetails ? '&?' + lookupDetails.component : '') +
  (taskId ? line`&.eid=${taskId}` : '')

/** Claim work and record the history that another collaborator can resume. */
export let WorkQueue = (props: WorkQueueProps): JSX.Element => {
  let tasks = useAnswered(props.app, queueLine(props))
  let sourced = useAnswered(props.app, sourcesQuery)
  let rows = tasks.rows as Task[]
  let sources = sourced.rows as WorkSource[]
  let [selected, select] = useState<string | null | undefined>(
    props.openHistory ? props.taskId : undefined,
  )
  let [filter, filterBy] = useState(props.conversations ? 'person' : '')
  let now = useNow(rows, props.clock ?? system)
  let byId = new Map(sources.map((s) => [s.entity.eid, s]))
  let standing = useConversations(
    props.actor ? props.conversations : undefined,
    props.conversations
      ? rows.map((row) => row.entity.eid).sort().join(',')
      : '',
    props.conversations
      ? rows.flatMap((row) => eidOf(row.work_review?.attempt) ?? []).sort()
        .join(',')
      : '',
  )
  let active = props.taskId ? '' : filter
  let current = byId.get(active)
  let requests = useRows(
    props.app,
    '.work_question.label&!completed&.comment&?doc',
  ) as Entry[]
  let byTask = new Map<string, Entry[]>()
  for (let request of requests) {
    let task = eidOf(request.comment?.target)
    if (task) byTask.set(task, [...byTask.get(task) ?? [], request])
  }
  let open = rows.filter((row) => {
    if (props.conversations && (row.work_review || standing[row.entity.eid])) {
      return true
    }
    return !finished(row) && (!row.work_review || byTask.has(row.entity.eid))
  })
  let counts = new Map<string, number>()
  let needsPerson = 0
  for (let row of open) {
    let id = eidOf(row.work_lookup?.source)
    if (!id) continue
    counts.set(id, (counts.get(id) ?? 0) + 1)
    if (byId.get(id)?.work_source.agents === false) needsPerson++
  }
  let ordered = (active
    ? open.filter((row) => {
      let id = eidOf(row.work_lookup?.source)
      return active == 'person'
        ? byId.get(id ?? '')?.work_source.agents === false ||
          !!(props.conversations &&
            (row.work_review || standing[row.entity.eid]))
        : id == active
    })
    : [...rows]).sort((a, b) =>
      Number(finished(a)) - Number(finished(b)) ||
      priority(a) - priority(b) ||
      String(a.doc?.title ?? '').localeCompare(String(b.doc?.title ?? ''))
    )
  let item = ordered.find((r) => r.entity.eid == selected) ??
    (!props.conversations &&
        (props.taskId || (!props.upload && active && selected !== null))
      ? ordered[0]
      : undefined)
  let sourceLink: SourceLink = (id) => {
    let source = byId.get(id)
    return source ? linkToSource(source) : props.sourceLink?.(id)
  }
  let title = current
    ? `Look up in ${sourceName(current)}`
    : active == 'person'
    ? 'Lookups that need a person'
    : 'Work queue'
  return h(
    'section',
    { 'aria-label': 'Work queue' },
    h(
      Card,
      { title: props.conversations ? null : title },
      sources.length && !props.taskId
        ? h(
          Form.Label,
          {},
          props.conversations ? null : 'Worklist',
          h(
            Field,
            {
              choose: true,
              'aria-label': 'Worklist',
              value: active,
              onChange: (
                { currentTarget }: { currentTarget: { value: string } },
              ) => {
                filterBy(currentTarget.value)
                select(undefined)
              },
            },
            h('option', { value: '' }, 'All tasks'),
            h('option', { value: 'person' }, `Needs a person (${needsPerson})`),
            sources.map((source) => {
              let id = source.entity.eid
              return h(
                'option',
                { key: id, value: id },
                `${sourceName(source)} (${counts.get(id) ?? 0})`,
              )
            }),
          ),
        )
        : null,
      current && !props.conversations
        ? h(
          Body,
          {},
          h(
            State,
            {},
            current.work_source.agents
              ? 'Agents can look here'
              : 'Needs a person',
          ),
          current.work_source.url && linkToSource(current).href
            ? h(
              'p',
              {},
              h('a', {
                href: linkToSource(current).href,
                target: '_blank',
                rel: 'noopener noreferrer',
              }, `Open ${sourceName(current)}`),
            )
            : null,
        )
        : null,
      props.actor && !active && !props.taskId
        ? fold({
          ...props,
          at: `${props.place}:new`,
          label: 'Add task',
          fields: (v) => {
            let fields = sources.length
              ? lookupFields(sources, props.lookupDetails, false)
              : []
            return [
              ...newFields,
              ...(text(v, 'source') ? fields : fields.slice(0, 1)),
            ]
          },
          write: (v) => [{
            ...task(text(v, 'title'), text(v, 'body') || undefined),
            ...text(v, 'source')
              ? {
                work_lookup: lookupFrom(v, sources),
                ...detailsPatch(v, props.lookupDetails),
              }
              : {},
          }],
        })
        : null,
      props.actor && !active && !props.taskId
        ? fold({
          ...props,
          at: `${props.place}:source`,
          label: 'Add source',
          fields: [
            input('title', 'Name'),
            { ...input('url', 'Website', 'text', false), type: 'url' },
            input('agents', 'Agents can use this source', 'check', false),
          ],
          write: (
            v,
          ) => [
            workSource(
              text(v, 'title'),
              v.agents === true,
              text(v, 'url') || undefined,
            ),
          ],
        })
        : null,
      ordered.length
        ? h(
          Rows,
          { mod: 'ruled' },
          ordered.map((row) => {
            let id = row.entity.eid
            let source = byId.get(eidOf(row.work_lookup?.source) ?? '')
            let requests = byTask.get(id)
            let worklist = !!props.upload &&
              (!!active || source?.work_source.agents === false)
            let lookup =
              props.upload && (props.conversations || active || row == item) &&
                props.actor && source &&
                row.work_lookup
                ? h(LookupSubmit, {
                  key: token(row.work_lookup) ?? id,
                  row,
                  source,
                  details: props.lookupDetails,
                  actor: props.actor,
                  now: (props.clock ?? system).now,
                  at: `${props.place}:${id}:${token(row.work_lookup)}`,
                  apply: props.apply,
                  drafts: props.drafts,
                  upload: props.upload,
                  compact: !!props.conversations,
                  allowed: mayRecord(row, props.actor, now),
                })
                : null
            if (props.conversations) {
              return h(
                Rows.Item,
                { key: id },
                h(
                  'article',
                  { style: { flexBasis: '100%', minWidth: 0 } },
                  h('h3', {}, row.doc?.title || 'Untitled lead'),
                  !finished(row)
                    ? h(LookupBrief, {
                      row,
                      details: props.lookupDetails,
                      source,
                      compact: true,
                    })
                    : null,
                  lookup,
                  h(ConversationLine, {
                    api: props.conversations,
                    actor: props.actor,
                    app: props.app,
                    apply: props.apply,
                    row,
                    standing: standing[id],
                  }),
                  h(
                    More,
                    {
                      open: row == item,
                      onToggle: (event: Event) => {
                        let open =
                          (event.currentTarget as HTMLDetailsElement).open
                        if (open && row != item) select(id)
                        if (!open && row == item) select(null)
                      },
                    },
                    h(More.Summary, {}, 'Lead details and history'),
                    row == item
                      ? h(Detail, { ...props, row, now, sources, sourceLink })
                      : null,
                  ),
                ),
              )
            }
            return h(
              Rows.Item,
              { key: row.entity.eid },
              h(
                Rows.Main,
                {},
                h(
                  Rows.Name,
                  {},
                  h(More.Mark, {
                    type: 'button',
                    'aria-expanded': row == item,
                    onClick: () => select(row == item ? null : row.entity.eid),
                  }, String(row.doc?.title ?? 'Untitled task')),
                ),
                h(Rows.Meta, {}, h(State, {}, status(row, now))),
              ),
              h(
                Rows.Detail,
                { mod: 'plain' },
                h(LookupBrief, { row, details: props.lookupDetails, source }),
                lookup,
                worklist && requests
                  ? h(History, {
                    app: props.app,
                    rows: requests,
                    task: id,
                    place: props.place,
                    form: props.actor
                      ? { drafts: props.drafts, apply: props.apply }
                      : undefined,
                  })
                  : null,
                row == item
                  ? h(Detail, {
                    ...props,
                    key: row.entity.eid,
                    row,
                    now,
                    sources,
                    sourceLink,
                    worklist,
                  })
                  : null,
              ),
            )
          }),
        )
        : h(Answer, {
          // A worklist is chosen by source, so it is known empty only once
          // the sources have answered too.
          answered: {
            ...active && tasks.ready && !sourced.ready ? sourced : tasks,
            rows: [],
          },
          loading: 'Loading tasks…',
          failed: 'The tasks could not load.',
          empty: active ? 'No open lookups.' : 'No tasks yet.',
          children: () => null,
        }),
    ),
  )
}
