import type { Bundle } from '@yaks/graph'
import { line } from '@yaks/query'
import { Body, Empty, More, Rows, Stamp, Time } from '@yaks/ui/parts'
import { type Front, useRows } from '@yaks/ux'
import { createElement as h, type JSX, type ReactNode } from 'react'
import {
  answer,
  type Doc,
  eidOf,
  originalsOf,
  originalsQuery,
  type Outcome,
  type Ref,
  webLink,
} from './work.ts'
import { input, QueueForm, type QueueFormProps, text } from './queue-form.ts'

/** A link from a source record to its page in the app or to the original. */
export type SourceLink = (
  eid: string,
) => { label: string; href?: string } | null | undefined

let labels: Record<string, string> = {
  found: 'Found',
  partial: 'Partly found',
  negative: 'Negative result',
  blocked: 'Blocked',
}

export type Entry = Bundle & {
  doc?: Doc | null
  created?: { at?: string; by?: Ref } | null
  work_attempt?: {
    scope?: string
    query?: string
    outcome: Outcome
    source?: Ref
    next?: string
  } | null
  work_evidence?: {
    source?: Ref
    locator?: string
    url?: string
    attachment?: Ref
  } | null
  comment?: { target?: Ref; reply_to?: Ref } | null
  work_question?: { label?: string } | null
  commit?: { message?: string } | null
}

let kind = (b: Entry) => {
  if (b.work_attempt) return 'Attempt'
  if (b.work_evidence) return 'Evidence'
  if (b.work_question) {
    return b.completed ? 'Answered question' : 'Open question'
  }
  if (b.work_handoff) return 'Handoff'
  if (b.commit) return 'Commit'
  return b.comment?.reply_to ? 'Reply' : 'Comment'
}

export let nameOf = (ref?: Ref | null): string | undefined =>
  typeof ref == 'string' ? ref : ref?.name || ref?.eid

let sourceOf = (b: Entry) => b.work_evidence?.source ?? b.work_attempt?.source

let linkTo = (
  source: Ref | undefined,
  link?: SourceLink,
  docs?: ReadonlyMap<string, Doc>,
): ReactNode => {
  let id = eidOf(source)
  if (!id) return null
  let doc = docs?.get(id)
  let { label, href } = link?.(id) ??
    { label: doc?.title || nameOf(source) || id }
  return doc?.body && !href
    ? h(
      More,
      {},
      h(More.Summary, {}, `Source ${label}`),
      h('p', {}, doc.body),
    )
    : h('p', {}, 'Source ', href ? h('a', { href }, label) : label)
}

export type HistoryProps = {
  fileLink?: (blob: string) => string
  app: Pick<Front, 'watch'>
  rows: Entry[]
  task: string
  place: string
  form?: Pick<QueueFormProps, 'apply' | 'drafts'>
  sourceLink?: SourceLink
}

type OriginalLink = ReturnType<typeof originalsOf>[number]

let WithSources = (
  { ids, originals, ...props }: HistoryProps & {
    ids: string[]
    originals: OriginalLink[]
  },
): JSX.Element => {
  let rows = useRows(props.app, line`.eid=${ids}&?doc&?attachment`) as Entry[]
  let docs = new Map(
    rows.flatMap((row) => row.doc ? [[row.entity.eid, row.doc] as const] : []),
  )
  let uploads = new Map(rows.map((row) => [
    row.entity.eid,
    row.attachment as { blob?: Ref; name?: string } | undefined,
  ]))
  return h(Entries, { ...props, docs, uploads, originals })
}

let WithLinks = (props: HistoryProps & { originals?: OriginalLink[] }) => {
  let originals = props.originals ?? []
  let ids = [
    ...new Set(
      props.rows.map((row) => eidOf(sourceOf(row))).filter(
        (id) => id != null,
      ),
    ),
  ].sort()
  let missing = [
    ...new Set([
      ...ids.filter((id) => !props.sourceLink?.(id)),
      ...originals.map(({ attachment }) => attachment),
    ]),
  ].sort()
  return missing.length
    ? h(WithSources, { ...props, ids: missing, originals })
    : h(Entries, props)
}

let WithOriginals = ({ ids, ...props }: HistoryProps & { ids: string[] }) => {
  let originals = originalsOf(useRows(props.app, originalsQuery(ids)))
  return h(WithLinks, { ...props, originals })
}

export let History = (props: HistoryProps): JSX.Element => {
  let ids = props.fileLink
    ? props.rows.filter((row) => row.work_evidence).map((row) => row.entity.eid)
      .sort()
    : []
  return ids.length ? h(WithOriginals, { ...props, ids }) : h(WithLinks, props)
}

let Entries = ({
  rows,
  task,
  place,
  form,
  sourceLink,
  docs,
  fileLink,
  uploads,
  originals,
}: HistoryProps & {
  docs?: ReadonlyMap<string, Doc>
  uploads?: Map<string, { blob?: Ref; name?: string } | undefined>
  originals?: OriginalLink[]
}): JSX.Element => {
  let replies = new Map<string, Entry[]>()
  for (let row of rows) {
    let parent = eidOf(row.comment?.reply_to)
    if (!parent) continue
    let list = replies.get(parent) ?? []
    list.push(row)
    replies.set(parent, list)
  }
  let ids = new Set(rows.map((b) => b.entity.eid))
  let draw = (b: Entry, seen = new Set<string>()): JSX.Element => {
    let id = b.entity.eid
    let thread = replies.get(id)?.filter((r) =>
      !seen.has(r.entity.eid) &&
      r.entity.eid != id
    )
    let time = b.created?.at
    let author = nameOf(b.created?.by)
    let attempt = b.work_attempt
    let url = webLink(b.work_evidence?.url)
    let attachments = originals?.filter((original) => original.evidence == id)
    let source = sourceOf(b)
    let message = b.commit?.message
    let title = b.doc?.title
    let body = b.doc?.body
    return h(
      Rows.Item,
      { key: id },
      h(
        Body,
        {},
        h('h3', {}, title || kind(b)),
        h(
          Stamp,
          {},
          title ? kind(b) : null,
          attempt ? labels[String(attempt.outcome)] : null,
          author,
          time ? h(Time, { at: time }) : null,
        ),
        attempt?.scope ? h('p', {}, 'Scope ', String(attempt.scope)) : null,
        attempt?.query ? h('p', {}, 'Tried ', String(attempt.query)) : null,
        body ? (url ? h(Body.Source, {}, body) : h('p', {}, body)) : null,
        attempt?.next ? h('p', {}, 'Next step ', String(attempt.next)) : null,
        linkTo(source, sourceLink, docs),
        b.work_evidence?.locator
          ? h('p', {}, 'Location ', String(b.work_evidence.locator))
          : null,
        url
          ? h(
            'p',
            {},
            h(
              'a',
              { href: url, target: '_blank', rel: 'noopener noreferrer' },
              'Open record',
            ),
          )
          : null,
        fileLink && attachments?.map(({ attachment, position }) => {
          let file = uploads?.get(attachment)
          let blob = eidOf(file?.blob)
          return blob
            ? h(
              'p',
              { key: position },
              h('a', {
                href: fileLink(blob),
                target: '_blank',
                rel: 'noopener noreferrer',
              }, file?.name || 'Open uploaded file'),
            )
            : null
        }),
        b.commit ? h('p', {}, h('code', {}, id)) : null,
        message ? h(Body.Source, {}, message) : null,
        thread?.length
          ? h(
            Rows,
            { mod: 'nested' },
            thread.map((row) => draw(row, new Set(seen).add(id))),
          )
          : null,
        form && b.work_question && !b.completed
          ? h(
            More,
            { open: !!b.work_question.label },
            h(More.Summary, {}, 'Answer question'),
            h(QueueForm, {
              ...form,
              at: `${place}:answer:${id}`,
              label: 'Save answer',
              fields: [
                input(
                  'body',
                  b.work_question.label || 'Answer',
                  b.work_question.label ? 'text' : 'lines',
                ),
              ],
              write: (values) => answer(task, id, text(values, 'body')),
            }),
          )
          : null,
      ),
    )
  }
  let roots = rows.filter((b) => !ids.has(eidOf(b.comment?.reply_to) ?? ''))
  return roots.length
    ? h(Rows, { mod: 'ruled' }, roots.map((row) => draw(row)))
    : h(Empty, {}, 'No history yet.')
}
