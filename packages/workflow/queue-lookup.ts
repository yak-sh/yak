import type { Bundle } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { Body, More } from '@yaks/ui/parts'
import type { FieldSpec, Values } from '@yaks/ux'
import { createElement as h, type JSX } from 'react'
import { input, QueueForm, type QueueFormProps, text } from './queue-form.ts'
import {
  eidOf,
  type Lookup,
  planLookup,
  recordLookup,
  type Task,
  webLink,
  type WorkSource,
} from './work.ts'

/** Additional app fields describing the current lookup. */
export type LookupDetails = {
  component: string
  fields: FieldSpec[]
}

export let sourceName = (source: WorkSource): string =>
  source.doc?.title || 'Untitled source'

export let sourceLink = (source: WorkSource) => ({
  label: sourceName(source),
  href: webLink(source.work_source.url),
})

let sourceChoices = (sources: WorkSource[]) => {
  let counts = new Map<string, number>()
  for (let source of sources) {
    let name = sourceName(source)
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return new Map(sources.map((source) => {
    let name = sourceName(source)
    let id = source.entity.eid
    return [counts.get(name) == 1 ? name : `${name} · ${id}`, id] as const
  }))
}

export let lookupFields = (
  sources: WorkSource[],
  details?: LookupDetails,
  required = true,
): FieldSpec[] => [
  {
    ...input('source', 'Source', 'choice', required),
    options: [...sourceChoices(sources).keys()],
  },
  input('query', 'What to find', 'lines'),
  { ...input('lookup_url', 'Direct lookup link', 'text', false), type: 'url' },
  ...details?.fields ?? [],
]

export let lookupFrom = (v: Values, sources: WorkSource[]): Lookup => {
  let source = sourceChoices(sources).get(text(v, 'source'))
  if (!source) throw new Error('Choose a source.')
  return {
    source,
    query: text(v, 'query'),
    url: text(v, 'lookup_url') || undefined,
  }
}

export let lookupDetails = (row: Task, details?: LookupDetails): Values => {
  let value = details && row[details.component]
  return value && typeof value == 'object' ? { ...value } : {}
}

export let detailsPatch = (
  v: Values,
  details?: LookupDetails,
  row?: Task,
): Record<string, unknown> & Pick<Bundle, '$was'> => {
  if (!details) return {}
  let current = row && lookupDetails(row, details)
  let keys = details.fields.map((f) => String(f.path[0]))
  return {
    [details.component]: Object.fromEntries(
      keys.map((key) => [key, text(v, key) || null]),
    ),
    ...row
      ? {
        $was: {
          [details.component]: Object.fromEntries(
            keys.map((key) => [key, token(current?.[key])]),
          ),
        },
      }
      : {},
  }
}

let withDetails = (
  patch: Bundle,
  v: Values,
  spec?: LookupDetails,
  row?: Task,
): Bundle => {
  let { $was, ...details } = detailsPatch(v, spec, row)
  return {
    ...patch,
    ...details,
    $was: { ...patch.$was, ...$was as Bundle['$was'] },
  }
}

export let describeLookup = (row: Task, details?: LookupDetails): string[] => {
  let v = lookupDetails(row, details)
  return details?.fields.flatMap((f) => {
    let value = text(v, String(f.path[0]))
    return value ? [`${f.label}: ${value}`] : []
  }) ?? []
}

let sourceValue = (sources: WorkSource[], id?: string): string | undefined =>
  [...sourceChoices(sources)].find(([, eid]) => eid == id)?.[0]

let resultFields = (
  v: Values,
  sources: WorkSource[],
  details?: LookupDetails,
): FieldSpec[] => [
  { ...input('outcome', 'Result', 'choice'), options: ['Found', 'Not found'] },
  ...v.outcome
    ? [
      input('scope', 'What you checked'),
      ...v.outcome == 'Found'
        ? [
          input('body', 'Transcription', 'lines'),
          input('locator', 'Page or image'),
          { ...input('url', 'Record link', 'text', false), type: 'url' },
        ]
        : [input('body', 'Search notes', 'lines', false)],
      input('followup', 'There’s another lookup for this lead', 'check', false),
      ...v.followup ? lookupFields(sources, details) : [],
    ]
    : [],
]

type Props = Pick<QueueFormProps, 'at' | 'drafts' | 'apply'> & {
  row: Task
  sources: WorkSource[]
  details?: LookupDetails
  actor: string
  now: () => number
}

export let LookupPlan = ({
  row,
  sources,
  details,
  actor,
  now,
  at,
  ...form
}: Props): JSX.Element =>
  h(
    More,
    {},
    h(More.Summary, {}, row.work_lookup ? 'Edit lookup' : 'Plan lookup'),
    h(QueueForm, {
      ...form,
      at: at + ':plan',
      label: 'Save lookup',
      fields: lookupFields(sources, details),
      initial: {
        ...lookupDetails(row, details),
        source: sourceValue(sources, eidOf(row.work_lookup?.source)),
        query: row.work_lookup?.query,
        lookup_url: row.work_lookup?.url,
      },
      write: (v) => [
        withDetails(
          planLookup(row, actor, now(), lookupFrom(v, sources)),
          v,
          details,
          row,
        ),
      ],
    }),
  )

export let LookupReport = ({
  row,
  sources,
  details,
  actor,
  now,
  at,
  ...form
}: Props): JSX.Element =>
  h(
    More,
    {},
    h(More.Summary, {}, 'Record result'),
    h(QueueForm, {
      ...form,
      at: at + ':result',
      label: 'Save result',
      fields: (v) => resultFields(v, sources, details),
      initial: {
        scope: describeLookup(row, details).join(' · ') ||
          sources.find((s) => s.entity.eid == eidOf(row.work_lookup?.source))
            ?.doc?.title,
      },
      write: (v) => {
        let next = v.followup ? lookupFrom(v, sources) : undefined
        let scope = text(v, 'scope')
        let body = text(v, 'body')
        let [patch, ...history] = recordLookup(
          row,
          actor,
          now(),
          v.outcome == 'Found'
            ? {
              outcome: 'found',
              scope,
              body,
              locator: text(v, 'locator'),
              url: text(v, 'url') || undefined,
              next,
            }
            : { outcome: 'negative', scope, body, next },
        )
        return [next ? withDetails(patch, v, details, row) : patch, ...history]
      },
    }),
  )

export let lookupSearch = (
  row: Task,
  details?: LookupDetails,
  source?: WorkSource,
): string =>
  [
    source && 'Database: ' + sourceName(source),
    ...describeLookup(row, details),
    row.work_lookup?.query,
  ].filter(Boolean).join('\n')

export let LookupBrief = (
  { row, details, source, compact }: {
    row: Task
    details?: LookupDetails
    source?: WorkSource
    compact?: boolean
  },
): JSX.Element | null => {
  if (!row.work_lookup) return null
  let search = lookupSearch(row, details, source)
  let direct = webLink(row.work_lookup.url)
  let url = direct || webLink(source?.work_source.url)
  let link = (label: string) =>
    url
      ? h(
        'a',
        { href: url, target: '_blank', rel: 'noopener noreferrer' },
        label,
      )
      : label
  if (compact) {
    let { person, page, ...location } = lookupDetails(row, details)
    let where = [
      ...new Set(
        Object.values(location).filter((value) =>
          typeof value == 'string' && value.trim()
        ),
      ),
      page && 'Page or image ' + page,
    ].filter(Boolean).join(' · ')
    return h(
      Body,
      {},
      person ? h('p', {}, String(person)) : null,
      h('p', {}, row.work_lookup.query),
      source || url || where
        ? h(
          'p',
          {},
          link(source ? sourceName(source) : url ? 'Open lookup' : ''),
          where &&
            [source || url ? ' · ' : '', where],
        )
        : null,
    )
  }
  return h(
    Body,
    {},
    h(
      'p',
      { style: { whiteSpace: 'pre-line', overflowWrap: 'anywhere' } },
      search,
    ),
    url
      ? link(direct ? 'Open this lookup' : 'Open ' + sourceName(source!))
      : null,
  )
}
