// The Operator's visible tool work, projected from transcript calls and answers.
// Tool wording comes from the same tool records as the step details.
import type { Bundle, Comp } from '@yaks/graph/bundle'
import { joined, type Names } from '@yaks/session/conversation-data'
import { standingIn } from '@yaks/session/now'
import type { Marks } from '@yaks/session/state'
import { toolEid } from '@yaks/tools/result'
import { derivedEid } from '@yaks/graph/identity'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

let launches = new Set(['fork', 'spawn', 'helper_spawn', 'session_spawn'])
let launchIds = new Set([...launches].map(toolEid))

export let launching = (b: Bundle): boolean => {
  let c = comp(b, 'call')
  return !!c && (launches.has(String(c.name)) || launchIds.has(String(c.to)))
}

// The calls a model readies itself with: the tools it loads and the
// instructions it opens.
let readying = new Set(['tool_load', 'read_open'].map(toolEid))

/** Whether a call only got the model ready, which a person is never shown. */
export let preparing = (b: Bundle): boolean =>
  readying.has(String(comp(b, 'call')?.to))

/** Public explanation of a tool failure. Provider diagnostics and raw
 * tool output stay in the original transcript. */
export let whyStep = (result?: Bundle): string | undefined => {
  if (result?.interrupted) return 'The step was interrupted.'
  if (result?.exception || result?.failed) {
    return 'The tool stopped before completing the step.'
  }
  if (!result?.refusal) return
  switch (comp(result, 'refusal')?.code) {
    case 'access':
      return 'The tool did not have access.'
    case 'arguments':
      return 'The tool could not use the information it was given.'
    case 'conflict':
      return 'The requested change conflicted with existing information.'
    case 'limit':
      return 'The tool reached a limit.'
    case 'missing':
      return 'The tool could not find what it needed.'
    case 'unavailable':
      return 'The service did not respond.'
    default:
      return 'The tool declined the request.'
  }
}

export type ActivityStep = {
  id: string
  session?: string
  at: string
  label: string
  icon?: string
  running?: true
  why?: string
  href?: string
}

export let activitySteps = (
  entries: Bundle[],
  names: Names,
  href?: string,
): ActivityStep[] =>
  joined(entries).flatMap(({ entry, result }) => {
    let call = comp(entry, 'call')
    if (!call || entry.archived || launching(entry) || preparing(entry)) {
      return []
    }
    let named = names(String(call.to), call.args as Comp)
    let why = whyStep(result) ?? whyStep(entry)
    let running = !result && !why && !entry.returned
    return [{
      id: entry.entity.eid,
      session: comp(entry, 'entry')?.session as string | undefined,
      at: String(comp(entry, 'created')?.at ?? ''),
      label: running || why ? named.doing : named.done,
      icon: named.icon,
      ...running ? { running: true } : {},
      ...why ? { why } : {},
      ...href ? { href } : {},
    }]
  })

/** What a session is at while no call of its is out: thinking, or finished.
 * Its id stays the same, so the line it draws settles in place. */
export let betweenCalls = (
  session: string,
  entries: Bundle[],
  marks?: Marks,
): ActivityStep | undefined => {
  let standing = standingIn(entries, marks)
  if (standing == 'waiting') return
  let running = standing == 'running'
  let answered = new Set(entries.map((b) => comp(b, 'result')?.call))
  if (running && entries.some((b) => b.call && !answered.has(b.entity.eid))) {
    return
  }
  return {
    id: derivedEid(['Between calls', session].join('|')),
    session,
    at: String(comp(entries.at(-1), 'created')?.at ?? ''),
    label: running ? 'Thinking…' : 'Thought it through',
    icon: 'think',
    ...running ? { running: true } : {},
  }
}

export let inOrderOfWork = (rows: ActivityStep[]): ActivityStep[] =>
  rows.toSorted((a, b) => a.at.localeCompare(b.at))

/** The active calls a session contributes to the conversation's aside. */
export type ActiveWork = Record<string, ActivityStep[]>

/** Tool work on reload and on the socket uses the same per-session grouping. */
export let activeWork = (steps: ActivityStep[]): ActiveWork => {
  let work: ActiveWork = {}
  for (let s of steps) {
    if (s.session && s.running) (work[s.session] ??= []).push(s)
  }
  return work
}

/** Who a notice says is answering, on an Operator's own page. */
export let OPERATOR = 'The Operator'

/** Keep delegation bookkeeping and getting ready out of the turn status, not
 * just its rows. */
export let workNames = (names: Names): Names => (tool, args) =>
  launchIds.has(tool)
    ? { doing: 'Preparing the work…', done: '', icon: 'run' }
    : readying.has(tool)
    ? { doing: 'Thinking…', done: '', icon: 'think' }
    : names(tool, args)
