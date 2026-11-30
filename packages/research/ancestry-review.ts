import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import {
  eidOf,
  evidence,
  type Lookup,
  reviewLookup,
  type Task,
  type WorkSource,
} from '@yaks/workflow/work'

export type Page = { page: number; location: string; text: string }

let detailKeys = [
  'archive',
  'parish',
  'volume',
  'years',
  'page',
  'person',
] as const
type Detail = typeof detailKeys[number]
type Fact = { statement: string; quote: string; page: number }
type Next = Lookup & Partial<Record<Detail, string>>
export type Reading = {
  summary: string
  transcription?: string
  facts: Fact[]
  next?: Next
  question?: { label: string; why: string }
  done: boolean
}

let words = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim()
let text = (value: unknown, length: number) =>
  typeof value == 'string' ? value.trim().slice(0, length) : ''

/** Accept only a known source and page-specific facts backed by a quote. */
export let reading = (
  answer: string,
  pages: Page[],
  sources: WorkSource[],
  current: Task['work_lookup'],
  hasOriginal: boolean,
): Reading => {
  let raw = JSON.parse(
    answer.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'),
  )
  let transcription = text(raw.transcription, 24000)
  let byPage = new Map(pages.map((p) => [p.page, words(p.text)]))
  if (!pages.length && transcription) byPage.set(1, words(transcription))
  let facts = (Array.isArray(raw.facts) ? raw.facts : []).slice(0, 24).flatMap(
    (f: Fact) => {
      let statement = text(f?.statement, 400)
      let quote = text(f?.quote, 800)
      return statement && quote && byPage.get(f.page)?.includes(words(quote))
        ? [{ statement, quote, page: f.page }]
        : []
    },
  )
  let reject = hasOriginal && (!facts.length || raw.matches !== true)
  let source = sources.find((s) => s.entity.eid === raw.next?.source)
  let query = text(raw.next?.query, 1200)
  let next = !reject && source && query &&
      !(source.entity.eid === eidOf(current?.source) &&
        words(query) === words(current?.query ?? ''))
    ? {
      source: source.entity.eid,
      query,
      ...Object.fromEntries(
        detailKeys.map((k) => [k, text(raw.next[k], 400) || null]),
      ),
    }
    : undefined
  let label = text(raw.question?.label, 100)
  let why = text(raw.question?.why, 400)
  return {
    summary: text(raw.summary, 2000),
    transcription: pages.length ? undefined : transcription,
    facts: reject ? [] : facts,
    next,
    question: !next && label && why ? { label, why } : undefined,
    done: !reject && !next && !label && raw.done === true,
  }
}

/** Preserve the original and cite each finding to the uploaded page. */
export let reviewed = (
  row: Task,
  attempt: string,
  file: { evidence: string; attachment: string; pages: Page[] } | undefined,
  answer: Reading,
): Bundle[] => {
  let next = answer.next
  let finish = next || answer.done
  let patch = reviewLookup(
    row,
    attempt,
    next && { source: next.source, query: next.query },
  )
  let task = row.entity.eid
  let source = eidOf(row.work_lookup?.source)!
  let history: Bundle[] = []
  if (file) {
    let transcription = file.pages.length
      ? file.pages.map((p) => p.location + '\n' + p.text).join('\n\n')
      : answer.transcription
    if (transcription) {
      history.push({
        entity: { eid: file.evidence },
        doc: {
          body: [transcription, answer.summary].filter(Boolean).join('\n\n'),
        },
      })
    }
    history.push(...answer.facts.flatMap((fact) => {
      let id = derivedEid(
        JSON.stringify(['research-finding', file.evidence, fact]),
      )
      let locator = file.pages.find((p) => p.page === fact.page)?.location ??
        'Image'
      return [
        {
          ...evidence(task, source, fact.statement, fact.quote, locator),
          entity: { eid: id },
          work_evidence: { task, source, locator, attachment: file.attachment },
        },
        {
          entity: { eid: derivedEid('research-citation|' + id) },
          research_citation: {
            subject: id,
            record: file.attachment,
            locator,
            stance: 'supports',
            note: fact.quote,
          },
        },
      ]
    }))
  }
  if (answer.question) {
    history.push({
      entity: { eid: '$question' },
      comment: { target: task },
      work_question: { label: answer.question.label },
      doc: { body: answer.question.why },
    })
  } else if (!finish || !file) {
    history.push({
      entity: { eid: '$review' },
      comment: { target: task },
      work_handoff: {},
      doc: { body: answer.summary || 'Agent review is still needed.' },
    })
  }
  return [
    finish
      ? {
        ...patch,
        ...(next
          ? {
            research_lookup: Object.fromEntries(
              detailKeys.map((k) => [k, next[k] ?? null]),
            ),
          }
          : {}),
      }
      : { entity: patch.entity, $was: patch.$was },
    ...history,
  ]
}
