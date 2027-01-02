/** Graph patches for a shared queue of tasks. The app supplies the actor,
 * the time and the graph that commits the patches. @module */
import { parseUrl } from '@yaks/fp'
import type { Bundle } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { type Built, line } from '@yaks/query'

/** References may carry the name the app graph knows for the actor. */
export type Ref = string | { eid: string; name?: string }
export let eidOf = (ref?: Ref | null): string | undefined =>
  typeof ref == 'string' ? ref : ref?.eid

export type Claim = { by?: Ref; until?: string; token?: string; session?: Ref }
export type Task = Bundle & {
  task: { status?: 'open' | 'wip' | 'done' | 'cancelled' }
  claim?: Claim | null
  doc?: Doc | null
  filed?: { priority?: number } | null
  work_lookup?: { source: Ref; query: string; url?: string } | null
  work_review?: { attempt: Ref; evidence?: Ref } | null
}

export type Doc = { title?: string; body?: string }
export type Lookup = { source: string; query: string; url?: string }
export type WorkSource = Bundle & {
  doc?: Doc | null
  work_source: { agents: boolean; url?: string }
}

export type Outcome = 'found' | 'partial' | 'negative' | 'blocked'
export type Attempt = {
  scope: string
  query: string
  outcome: Outcome
  source?: string
  next?: string
}

/** Tasks and the marks required for guarded writes. */
export let tasksQuery: string =
  '.task&?doc&?filed&?claim&?completed&?cancelled&?work_lookup&?work_review'

export let sourcesQuery: string = '.work_source&?doc .order=doc.title'

/** The task's history, including questions with their replies and commits. */
export let historyQuery = (task: string): Built =>
  line`(.work_attempt.task=${task}|.work_evidence.task=${task}|.comment.target=${task}|.commit.target=${task})&?doc&?created&?completed&?work_question&?work_handoff .order=-created.at`

export let finished = (row: Task): boolean =>
  !!(row.completed || row.cancelled || row.task.status == 'done' ||
    row.task.status == 'cancelled')

/** An expired shared claim is available. A local session claim lasts until
 * its harness releases it. */
export let holder = (
  claim: Claim | null | undefined,
  now: number,
): Ref | null =>
  claim?.session ??
    (claim?.by && Date.parse(claim.until ?? '') > now ? claim.by : null)

let guard = (row: Task): NonNullable<Bundle['$was']> => ({
  tombstone: { '': null },
  claim: {
    by: token(eidOf(row.claim?.by)),
    until: token(row.claim?.until),
    token: token(row.claim?.token),
    session: token(eidOf(row.claim?.session)),
  },
  completed: { '': null },
  cancelled: { '': null },
})

export type ClaimAction = 'take' | 'renew' | 'release' | 'finish' | 'handoff'

/** An hour allows a collaborator to recover work after a closed session. */
export let leaseMs: number = 60 * 60 * 1000

/** Guard the claim and the open task in the same transaction as the action.
 * Pass the task as read, so an action on a stale page cannot overwrite a
 * newer claim. Handoff text is saved in that same transaction. */
export let claimWork = (
  row: Task,
  by: string,
  action: ClaimAction,
  now: number,
  { token: nonce, body }: { token?: string; body?: string } = {},
): Bundle[] => {
  if (!by) throw new Error('Sign in to claim work.')
  if (finished(row)) throw new Error('This task is closed.')
  let held = eidOf(holder(row.claim, now))
  if (action == 'take' ? held : row.claim?.session || held != by) {
    throw new Error(
      action == 'take'
        ? 'This task is already claimed.'
        : 'You no longer hold this task. Claim it again to continue.',
    )
  }
  let keep = action == 'take' || action == 'renew'
  if (keep && !nonce) throw new Error('Mint a token for this claim.')
  let patch: Bundle = {
    entity: { eid: row.entity.eid },
    $was: guard(row),
    claim: keep
      ? { by, until: new Date(now + leaseMs).toISOString(), token: nonce }
      : null,
    ...action == 'finish' ? { completed: {} } : {},
  }
  return action == 'handoff'
    ? [patch, note(row.entity.eid, 'handoff', body ?? '')]
    : [patch]
}

export let task = (title: string, body?: string): Bundle => ({
  entity: { eid: '$task' },
  task: {},
  doc: { title, body },
})

export let attempt = (
  task: string,
  title: string,
  body: string,
  details: Attempt,
): Bundle => ({
  entity: { eid: '$attempt' },
  work_attempt: { task, ...details },
  doc: { title, body },
})

export let evidence = (
  task: string,
  source: string,
  title: string,
  body: string,
  locator?: string,
  url?: string,
): Bundle => ({
  entity: { eid: '$evidence' },
  work_evidence: { task, source, locator, url },
  doc: { title, body },
})

export let webLink = (value?: string): string | undefined => {
  let url = value && parseUrl(value)
  if (url && (url.protocol == 'https:' || url.protocol == 'http:')) {
    return url.href
  }
}

export let workSource = (
  title: string,
  agents: boolean,
  url?: string,
): Bundle => {
  if (url && !webLink(url)) throw new Error('Enter a website URL.')
  return {
    entity: { eid: '$source' },
    doc: { title },
    work_source: { agents, url },
  }
}

export let mayRecord = (row: Task, by: string, now: number): boolean => {
  let held = holder(row.claim, now)
  return !!by && !finished(row) && !row.work_review &&
    (!held || (!row.claim?.session && eidOf(held) == by))
}

let lookupGuard = (row: Task): NonNullable<Bundle['$was']> => ({
  ...guard(row),
  work_lookup: {
    source: token(eidOf(row.work_lookup?.source)),
    query: token(row.work_lookup?.query),
    url: token(row.work_lookup?.url),
  },
  work_review: {
    attempt: token(eidOf(row.work_review?.attempt)),
    evidence: token(eidOf(row.work_review?.evidence)),
  },
})

let lookupPatch = (lookup: Lookup) => {
  if (!lookup.source || !lookup.query.trim()) {
    throw new Error('Choose a source and describe what to find.')
  }
  if (lookup.url && !webLink(lookup.url)) throw new Error('Enter a lookup URL.')
  return { ...lookup, url: lookup.url || null }
}

export let planLookup = (
  row: Task,
  by: string,
  now: number,
  lookup: Lookup,
): Bundle => {
  if (!mayRecord(row, by, now)) {
    throw new Error('This task is closed or claimed by someone else.')
  }
  return {
    entity: { eid: row.entity.eid },
    $was: lookupGuard(row),
    work_lookup: lookupPatch(lookup),
  }
}

export type LookupResult =
  & {
    scope: string
    next?: Lookup
  }
  & (
    | { outcome: 'found'; body: string; locator: string; url?: string }
    | { outcome: 'negative'; body?: string }
  )

/** Record the scoped attempt, any evidence, and the next lookup or completion
 * in one write. An unclaimed task can be worked directly from its source list. */
export let recordLookup = (
  row: Task,
  by: string,
  now: number,
  result: LookupResult,
): Bundle[] => {
  let current = row.work_lookup
  let source = eidOf(current?.source)
  if (!current || !source) throw new Error('This task needs a source.')
  if (!result.scope.trim()) throw new Error('Enter the scope you checked.')
  if (
    result.next?.source == source &&
    result.next.query.trim() == current.query.trim()
  ) {
    throw new Error('Describe a different lookup if there is more to do.')
  }
  let patch: Bundle = result.next ? planLookup(row, by, now, result.next) : {
    ...planLookup(row, by, now, { ...current, source }),
    completed: {},
  }
  patch.claim = null
  let id = row.entity.eid
  let tried = (title: string, body: string) =>
    attempt(id, title, body, {
      source,
      scope: result.scope,
      query: current.query,
      outcome: result.outcome,
      next: result.next?.query,
    })
  if (result.outcome == 'negative') {
    return [
      patch,
      tried(
        'Not found',
        result.body || 'No matching record in the scope checked.',
      ),
    ]
  }
  if (!result.body.trim() || !result.locator.trim()) {
    throw new Error('Enter a transcription and the page or image.')
  }
  if (result.url && !webLink(result.url)) throw new Error('Enter a record URL.')
  return [
    patch,
    tried(
      'Record found',
      `See the transcription and citation at ${result.locator}.`,
    ),
    evidence(
      id,
      source,
      'Record transcription',
      result.body,
      result.locator,
      result.url,
    ),
  ]
}

export type LookupSubmission =
  | { attachment: string; name: string }
  | { files: { attachment: string; name: string }[] }
  | { note?: string }

type Original = Bundle & {
  work_evidence?: { attachment?: Ref } | null
  work_original?: { evidence: Ref; attachment: Ref; position: number } | null
}

/** Read the original files of one or more evidence entries, including single uploads. */
export let originalsQuery = (ids: string | string[]): Built =>
  line`(.eid=${ids}&.work_evidence|.work_original.evidence=${ids})`

export let originalsOf = (
  rows: Original[],
): { evidence: string; attachment: string; position: number }[] =>
  rows.flatMap((row) => {
    let part = row.work_original
    let evidence = part ? eidOf(part.evidence) : row.entity.eid
    let attachment = eidOf(part?.attachment ?? row.work_evidence?.attachment)
    return evidence && attachment
      ? [{ evidence, attachment, position: part?.position ?? 0 }]
      : []
  }).sort((a, b) => a.position - b.position)

/** Keep the person's result and the handoff together. Review owns what
 * happens to the lead next. */
export let submitLookup = (
  row: Task,
  by: string,
  now: number,
  scope: string,
  result: LookupSubmission,
): Bundle[] => {
  let current = row.work_lookup
  let source = eidOf(current?.source)
  if (!current || !source) throw new Error('This task needs a source.')
  let files = 'files' in result
    ? result.files
    : 'attachment' in result
    ? [result]
    : []
  let found = files.length > 0
  let names = files.map((file) => file.name).join(', ')
  let tried = attempt(
    row.entity.eid,
    found ? 'Record found' : 'Not found',
    names || ('note' in result && result.note?.trim()) ||
      'No matching record.',
    {
      source,
      scope,
      query: current.query,
      outcome: found ? 'found' : 'negative',
    },
  )
  let patch = {
    ...planLookup(row, by, now, { ...current, source }),
    claim: null,
    work_review: {
      attempt: '$attempt',
      ...(found ? { evidence: '$evidence' } : {}),
    },
  }
  if (!found) return [patch, tried]
  let original = evidence(
    row.entity.eid,
    source,
    names,
    '',
    undefined,
    current.url,
  )
  if (files.length == 1) {
    return [patch, tried, {
      ...original,
      work_evidence: {
        ...original.work_evidence as object,
        attachment: files[0].attachment,
      },
    }]
  }
  return [
    patch,
    tried,
    original,
    ...files.map(({ attachment }, position) => ({
      entity: { eid: `$original${position}` },
      work_original: { evidence: '$evidence', attachment, position },
    })),
  ]
}

/** Close a reviewed lead or return it to the source worklist with a next lookup. */
export let reviewLookup = (
  row: Task,
  attempt: string,
  next?: Lookup,
): Bundle => {
  if (
    !row.work_review || eidOf(row.work_review.attempt) != attempt ||
    finished(row)
  ) {
    throw new Error('This lookup is no longer awaiting this review.')
  }
  if (
    next?.source == eidOf(row.work_lookup?.source) &&
    next?.query.trim() == row.work_lookup?.query.trim()
  ) {
    throw new Error('Describe a different lookup if there is more to do.')
  }
  return {
    entity: { eid: row.entity.eid },
    $was: lookupGuard(row),
    claim: null,
    work_review: null,
    ...next ? { work_lookup: lookupPatch(next) } : { completed: {} },
  }
}

export let note = (
  task: string,
  kind: 'comment' | 'handoff' | 'question',
  body: string,
): Bundle => {
  if (!body.trim()) throw new Error('Write a note before saving.')
  return {
    entity: { eid: '$note' },
    comment: { target: task },
    doc: { body },
    ...kind == 'handoff' ? { work_handoff: {} } : {},
    ...kind == 'question' ? { work_question: {} } : {},
  }
}

/** Save the answer and close its question together. */
export let answer = (
  task: string,
  question: string,
  body: string,
): Bundle[] => {
  let reply = note(task, 'comment', body)
  return [
    {
      entity: { eid: question },
      completed: {},
      $was: { completed: { '': null }, tombstone: { '': null } },
    },
    { ...reply, comment: { target: task, reply_to: question } },
  ]
}
