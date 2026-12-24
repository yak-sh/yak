import type { Bundle, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import { attachedTo } from '@yaks/blob/attachment'
import { askedOf, newestFirst } from './operator-arrival.ts'

/** Each person can discuss an app record without sharing their conversation. */
export let recordThread = (
  space: string,
  app: string,
  person: string,
  item: string,
): string =>
  derivedEid(JSON.stringify(['operator-record', space, app, person, item]))

export let recordInput = (thread: string, event: string): string =>
  derivedEid(JSON.stringify(['operator-record-input', thread, event]))

type RecordTurn = Bundle & {
  operator_answer?: { request: string; text: string }
}

export type RecordStatus = {
  request: string
  state: 'working' | 'answered' | 'failed'
  file?: string
  event?: string
  summary?: string
}

type Came = {
  resume?: string
  retry?: string
  files?: { name: string }[]
  context?: { event?: string }
}
let cameOf = (turn: Bundle) => askedOf(turn) as Came | undefined

/** The last answer ceases to describe the request as soon as it is retried. */
export let requestAnswer = <T extends Bundle>(
  last: T | undefined,
  retried: unknown,
): T | undefined => last?.entity.eid == retried ? undefined : last

/** Read the conversation's existing receipts without starting its model. */
export let recordStatuses = async (
  graph: Pick<Graph, 'read' | 'get'>,
  threads: string[],
): Promise<Map<string, RecordStatus>> => {
  let arrivals = await graph.read(
    line`.operator_arrival.resume=${threads}&?operator_screen&?failed&?created .order=-created.at`,
  )
  let [requests, sent] = await Promise.all([
    graph.read(
      line`.operator_request.resume=${threads}&?failed&?created .order=-created.at`,
    ),
    attachedTo(graph, arrivals.map((b) => b.entity.eid)),
  ])
  let turns = newestFirst(requests, arrivals) as RecordTurn[]
  let latest = new Map<string, RecordTurn>()
  let files = new Map<string, string>()
  let events = new Map<string, string>()
  for (let turn of turns) {
    let came = cameOf(turn)
    let thread = came?.resume
    if (!thread) continue
    if (!latest.has(thread)) latest.set(thread, turn)
    let names = (came?.files ?? sent.get(turn.entity.eid))
      ?.map((file) => file.name).join(', ')
    if (names && !files.has(thread)) files.set(thread, names)
    let event = came?.context?.event
    if (event && !events.has(thread)) events.set(thread, event)
  }
  if (!latest.size) return new Map()
  let ids = Array.from(latest.values(), (turn) => turn.entity.eid)
  let answers = await graph.read(
    line`.operator_answer.request=${ids}&?failed .order=-created.at`,
  ) as RecordTurn[]
  let byRequest = new Map<string, RecordTurn>()
  for (let answer of answers) {
    let id = answer.operator_answer!.request
    if (!byRequest.has(id)) byRequest.set(id, answer)
  }
  return new Map([...latest].map(([thread, turn]) => {
    let answer = requestAnswer(
      byRequest.get(turn.entity.eid),
      cameOf(turn)?.retry,
    )
    let summary = answer?.operator_answer?.text.split('\n').find((s) =>
      s.trim()
    )
    return [thread, {
      request: turn.entity.eid,
      state: turn.failed || answer?.failed
        ? 'failed'
        : answer
        ? 'answered'
        : 'working',
      file: files.get(thread),
      event: events.get(thread),
      summary,
    }]
  }))
}
