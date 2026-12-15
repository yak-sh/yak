import type { Bundle, Comp, Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { part as readPart, type Run } from '@yaks/effects/progress'
import type { Attempt } from '@yaks/effects'
import { CallError } from '@yaks/tools/errors'
import { caught } from '@yaks/workerd/defects'
import { derivedEid } from '@yaks/graph/identity'
import { inputOf } from '@yaks/session/intake'
import { type ChatApps, intakeProgress } from './operator-replies.ts'

let part = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

export let appLabels = (apps?: ChatApps): ChatApps | undefined =>
  apps && (() => chatPart('app labels', apps, new Map()))

/** An unavailable label or progress read leaves the conversation usable. */
export let chatPart = async <T>(
  name: string,
  read: () => Promise<T>,
  otherwise: T,
): Promise<T> => {
  let result = await readPart(
    read,
    (error) => caught(error, { request: 'operator ' + name }),
  )
  return result.ok ? result.value : otherwise
}

/** The effect retries the same intake, identified by the saved request. A
 * refusal ends it immediately. A delay that spends no attempt stays queued. */
export let intakeFailure = (
  row: Bundle,
  attempt: Attempt | undefined,
  error: unknown,
  task?: string,
): Bundle[] => {
  let refusal = error instanceof CallError ? error : undefined
  if (part(row, 'operator_request')?.channel == 'app') throw error
  if (!refusal) {
    if (
      (error as { retry?: { defer?: boolean } })?.retry?.defer ||
      attempt && !attempt.last()
    ) throw error
    let request = part(row, 'operator_request')
    caught(error, {
      request: 'operator intake',
      channel: String(request?.channel),
      space: String(request?.space),
    })
  }
  let reason = error instanceof Error ? error.message : String(error)
  let text = intakeProgress({ state: 'failed' }, refusal?.summary)
    .message
  return [
    { entity: row.entity, failed: { reason } },
    {
      entity: { eid: derivedEid('operator-answer|' + row.entity.eid) },
      ...refusal ? { refusal: { code: refusal.code } } : {},
      operator_answer: {
        request: row.entity.eid,
        text,
        ...task ? { task } : {},
      },
    },
  ]
}

/** The most recent run for each request, read only for messages that have
 * not reached a conversation. Never send raw effect data to the page. */
export let intakeRuns = async (g: Graph, ids: string[]) => {
  let rows = await chatPart('intake progress', async () =>
    g.read(
      line`.effect.target=${ids}&.effect.handler=operator_receive&.fields=effect.target,effect.state,effect.next,effect.waiting&.order=effect.at`,
    ), [])
  return new Map(rows.map((b) => {
    let run = part(b, 'effect')!
    return [String(run.target), intakeProgress(run as Run)]
  }))
}

/** A message not yet admitted to a session keeps the line id it will have
 * there. Its progress travels with that line so admission replaces both. */
export let arrivingLines = async (g: Graph, requests: Bundle[]) => {
  let ids = requests.map((r) => r.entity.eid)
  let [answers, current] = await Promise.all([
    chatPart(
      'intake answers',
      async () =>
        g.read(
          line`.operator_answer.request=${ids}&.fields=operator_answer.request,operator_answer.text,refusal.code&.order=created.at`,
        ),
      [],
    ),
    intakeRuns(g, ids),
  ])
  let answered = new Map(answers.map((b) => {
    let a = part(b, 'operator_answer')!
    return [a.request, b.refusal ? a.text : undefined]
  }))
  let waiting: Bundle[] = []
  let lines = requests.map((r): Bundle => {
    let item = r.entity.eid
    let answer = answered.get(item)
    let status = r.failed
      ? typeof answer == 'string'
        ? { state: 'failed', message: answer }
        : intakeProgress({ state: 'failed' })
      : current.get(item) ?? intakeProgress({})
    let input = {
      entity: { eid: inputOf(item) },
      content: { body: String(part(r, 'doc')?.body) },
      intake: {
        item,
        ...r.failed && !answer && part(r, 'operator_request')?.channel == 'chat'
          ? { retry: true }
          : {},
        ...status.state == 'failed' || status.state == 'retrying'
          ? { progress: status }
          : {},
      },
      created: { at: String(part(r, 'created')?.at) },
      channel: { name: String(part(r, 'operator_request')!.channel) },
    }
    if (!answered.has(item) && status.state != 'failed') waiting.push(input)
    return input
  })
  return { lines, waiting }
}
