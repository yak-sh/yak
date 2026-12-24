import type { Bundle, Comp, Tool } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { stepOf } from '@yaks/tools/title'

// Printable ASCII, not all spaces. Only a hash of it is kept (`binding`).
let REFERENCE = /^(?=.*[!-~])[ -~]{1,160}$/

export let ACTIVITY_AGE = 24 * 60 * 60 * 1000
export let RUNNING_AGE = 5 * 60 * 1000
export let ACTIVITY_LIMIT = 200
export let ACTIVITY_BYTES = 512

/** Opaque client metadata. Implementations that send it must use a stable
 * reference for the open conversation, unrelated to its title or location. */
export let CONVERSATION_META = 'app.yaks/conversation'

// Where each client says which of its conversations a call is from, ours
// first: ChatGPT, Claude, Cursor, VS Code and Codex. A Codex helper shares its
// root's `sessionId`, so its work is the same conversation's.
let CONVERSATIONS = [
  CONVERSATION_META,
  'openai/session',
  'com.anthropic/session',
  'gen_ai.conversation.id',
  'vscode.conversationId',
  'sessionId',
]

/** The conversation a call's metadata names, as its client spells it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(conversationIn({ 'openai/session': 'v1/a b' }), 'v1/a b')
 * equal(conversationIn({ 'com.anthropic/session': 'c1' }), 'c1')
 * equal(conversationIn({ [CONVERSATION_META]: 'ours', sessionId: 's' }), 'ours')
 * equal(conversationIn({ sessionId: ' ' }), undefined)
 * equal(conversationIn(undefined), undefined)
 * ```
 */
export let conversationIn = (
  meta?: Record<string, unknown>,
): string | undefined =>
  CONVERSATIONS.map((key) => meta?.[key]).find((ref): ref is string =>
    typeof ref == 'string' && REFERENCE.test(ref)
  )

export let MACHINE_META = 'app.yaks/machine'
export let CLIENT_META = 'app.yaks/client'

export type Conversation =
  | 'conversation'
  | 'operator'
  | 'session'
  | 'unavailable'
export type Binding = { group: string; kind: Conversation }
export type OperatorLink = { space: string; task: string }
export type ActivityApp = { id: string; name: string }
export type Activity = Binding & {
  id: string
  agent: string
  tool: string
  summary: string
  /** Start time, which bounds retention even if a reply is late. */
  at: number
  ended?: number
  outcome?: string
  failure?: 'refused' | 'failed'
  /** the word for what the call did, its step's (@yaks/tools `stepOf`),
   * which the skin draws as its icon (@yaks/ui `Glyph`) */
  icon?: string
  machine?: string
  app?: ActivityApp
  operator?: OperatorLink
}

/** A browser run is live state. Its reference never rides in a saved call. */
export type Viewer = { ref: string }
export type ActivityStep = Activity & { viewer?: Viewer }

export let ACTIVITY_LINE = '.connectedActivity&*'
export let ACTIVITY_WS = '/activity/ws'
export let ACTIVITY_LINK = '/connected-conversation'

export let activityRow = ({ id, ...step }: ActivityStep): Bundle => ({
  entity: { eid: id },
  connectedActivity: step,
})

export let activityStep = (row: Bundle): ActivityStep => ({
  id: row.entity.eid,
  ...row.connectedActivity as Omit<ActivityStep, 'id'>,
})

let UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
let MACHINE = /^[a-z\d][a-z\d.-]{0,47}$/i

export let activityMachine = (value: unknown): string | undefined =>
  typeof value == 'string' && MACHINE.test(value) ? value : undefined

export let activityAgent = (name: string): string => {
  switch (name.toLowerCase()) {
    case 'yak':
      return 'yak CLI'
    case 'agent':
    case '':
      return 'Connected agent'
    default:
      return name
  }
}

export let operatorLink = (
  space: string,
  task: unknown,
): OperatorLink | undefined =>
  UUID.test(space) && typeof task == 'string' && UUID.test(task)
    ? { space, task }
    : undefined

export let withOperator = (
  step: Activity,
  person: string,
  connection: string,
  operator: OperatorLink,
): Activity => ({
  ...step,
  ...step.kind == 'conversation' ? {} : {
    group: derivedEid(
      JSON.stringify([
        'connected Operator conversation',
        person,
        connection,
        operator.space,
        operator.task,
      ]),
    ),
    kind: 'operator',
  },
  operator,
})

/** A provider reference and a verified transport session are different
 * bindings. Neither one's input is kept in the projection. */
export let binding = (
  person: string,
  connection: string,
  explicit: unknown,
  session?: string,
): Binding => {
  let ref = typeof explicit == 'string' && REFERENCE.test(explicit)
    ? explicit
    : undefined
  let kind: Conversation = ref
    ? 'conversation'
    : session
    ? 'session'
    : 'unavailable'
  let group = derivedEid(JSON.stringify([
    'connected activity',
    person,
    connection,
    kind,
    ref ?? session,
  ]))
  return { kind, group }
}

// Only fixed selectors for built-in steps may reach their wording. In
// particular space, app, addresses, paths, and free text are never filled in.
let approved = (name: string, args?: Record<string, unknown>) =>
  name == 'app_files' &&
    ['list', 'read', 'write', 'delete'].some((op) => args?.op === op)
    ? { op: args!.op }
    : {}

let short = (text: string, size: number) =>
  text.replace(/\s+/g, ' ').trim().slice(0, size)

export let activity = (
  id: string,
  at: number,
  agent: string,
  bound: Binding,
  tool?: Pick<Tool, 'name' | 'title' | 'step' | 'readOnly'>,
  args?: Record<string, unknown>,
  finished = false,
): Activity => {
  let name = tool?.name ?? ''
  let selectors = approved(name, args)
  let words = tool && stepOf(tool, selectors)
  return {
    id,
    at,
    ...bound,
    agent: /[/:@]|\p{Cc}/u.test(agent) ? 'agent' : short(agent, 64),
    tool: short(name, 56) || 'Unknown tool',
    icon: words?.icon ?? 'tool',
    summary: short((finished ? words?.done : words?.doing) ?? 'Use a tool', 96),
  }
}

let REFUSALS = new Map([
  ['access', 'Access refused'],
  ['arguments', 'Check the tool arguments'],
  ['conflict', 'The requested change conflicts with existing work'],
  ['limit', 'A limit was reached'],
  ['missing', 'The requested item was unavailable'],
  ['tool', 'Tool unavailable'],
  ['too_large', 'The result was too large'],
  ['unavailable', 'Service temporarily unavailable'],
])

export let refusedActivity = (code: string): string =>
  REFUSALS.get(code) ?? 'Tool refused the request'

let REFUSED = new Set([...REFUSALS.values(), refusedActivity('')])

let rowsReturned = (n: number) => `${n} ${n == 1 ? 'row' : 'rows'} returned`

export let answerActivity = (
  tool: string,
  answer: Bundle[],
): string | undefined => {
  if (tool == 'graph_query' || tool == 'graph_show') {
    let value = (answer[0]?.output as Comp | undefined)?.value as
      | { count?: number; tally?: unknown; distinct?: unknown }
      | undefined
    if (tool == 'graph_query' && answer.length == 1 && value) {
      if (
        typeof value.count == 'number' && Number.isSafeInteger(value.count) &&
        value.count >= 0
      ) {
        return `${value.count} matched`
      }
      if (value.tally || value.distinct) return 'Summary returned'
    }
    return rowsReturned(answer.length)
  }
}

/** Keep UTF-8 byte size bounded even for non-ASCII connection names. */
export let boundedActivity = ({ machine, ...step }: Activity): Activity => {
  let { agent, summary } = step
  let size = () =>
    new TextEncoder().encode(JSON.stringify({
      ...step,
      agent: agent || 'Agent',
      summary,
      machine,
    })).length
  for (
    let extra = size() - ACTIVITY_BYTES;
    extra > 0;
    extra = size() - ACTIVITY_BYTES
  ) {
    if (machine) machine = undefined
    else if (summary) {
      summary = summary.slice(0, Math.max(0, summary.length - extra))
    } else if (agent) agent = agent.slice(0, Math.max(0, agent.length - extra))
    else {throw new Error(
        'Activity exceeds its byte budget without display text',
      )}
  }
  return {
    ...step,
    agent: agent || 'Agent',
    summary,
    ...machine ? { machine } : {},
  }
}

export let activityAt = (step: Activity) => step.ended ?? step.at

export let recentActivity = <T extends Activity>(
  rows: Iterable<T>,
  now: number,
): T[] =>
  [...rows].filter((step) => step.at + ACTIVITY_AGE > now)
    .sort((a, b) => activityAt(b) - activityAt(a) || b.id.localeCompare(a.id))
    .slice(0, ACTIVITY_LIMIT)

export let runningActivity = (step: Activity, now: number): boolean =>
  step.ended == null && step.at + RUNNING_AGE > now

export let stepOutcome = (step: Activity, now: number): string =>
  step.outcome == 'Finished' ? '' : step.outcome ??
    (step.ended != null
      ? ''
      : runningActivity(step, now)
      ? 'Running'
      : 'Outcome unavailable')

export let stepFailure = (step: Activity): Activity['failure'] =>
  step.failure ??
    (step.outcome == 'Failed' ? 'failed' : step.outcome &&
        REFUSED.has(step.outcome)
      ? 'refused'
      : undefined)
