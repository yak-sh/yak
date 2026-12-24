// A tool call an outside assistant makes, followed as a step of the person's
// connected activity: what it is doing, the app it works in, the Operator
// conversation it opened, and how it ended. A host lends where steps are kept.
import { type Bundle, mint } from '@yaks/graph'
import type { Invocation, Outcome, Rpc } from '@yaks/mcp'
import { background, caught } from '@yaks/workerd/defects'
import { at } from './command-pool.ts'
import {
  type Activity,
  activity,
  activityMachine,
  answerActivity,
  type Binding,
  binding,
  CLIENT_META,
  CONVERSATION_META,
  MACHINE_META,
  operatorLink,
  refusedActivity,
  withOperator,
} from './connected-activity.ts'
import { connectedWork, type Delivery, relayWork } from './connected-work.ts'
import { type Credential, scopeFor } from './connector-request.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { UNNAMED } from '@yaks/platform/instrument'

type Target = { space: Space; app: App }

/** What a host lends to follow a call. */
export type Watching = {
  /** the tool listed under a name */
  tool: (name: string) => Parameters<typeof activity>[4]
  /** the person's own machine, through the tunnel of the space at this eid */
  machine: (
    space: string,
  ) => Promise<
    {
      fetch: typeof fetch
      space: string
      tunnel: string
      service: string
    } | undefined
  >
  /** keep a step that ended */
  finished: (step: Activity, delivery?: Delivery) => Promise<void>
}

/** One call being followed. */
export type Observing = {
  bound: Binding
  /** the Operator conversation this call opened */
  link: (call: string, space: string, open: unknown) => void
  start: (invocation: Invocation) => Activity
  settled: (invocation: Invocation, result: Outcome, reach?: Target[]) => void
  /** an app the call worked in */
  app: (app: App) => void
}

/** Follow one tool call as a step of its caller's connected activity, or
 * nothing where the request is no call or comes from yaks.app's own pages. */
export let observing = (
  host: Watching,
  auth: Credential,
  rpc: Rpc,
  session?: string,
): Observing | undefined => {
  if (auth.via == 'session' || rpc.method != 'tools/call') return
  let meta = rpc.params?._meta as Record<string, unknown> | undefined
  let connection = auth.connection ?? auth.grant ?? auth.agent ?? auth.via
  let bound = binding(
    auth.person,
    connection,
    meta?.[CONVERSATION_META],
    session,
  )
  let named = () => host.tool(String(rpc.params?.name ?? ''))
  let current: Invocation | undefined
  let linked: ReturnType<typeof operatorLink>
  let machine = activityMachine(meta?.[MACHINE_META])
  let agent = meta?.[CLIENT_META] == 'yak' ? 'yak' : auth.agent ?? UNNAMED
  let appArgument = (rpc.params?.arguments as { app?: unknown })?.app
  let scoped = (typeof appArgument == 'string' && !!appArgument) ||
    scopeFor(rpc)?.includes('/')
  let apps = new Map<string, App>()
  let onlyApp = () => apps.size == 1 ? apps.values().next().value : undefined
  let remember = (app: App) => {
    if (apps.size >= 2 || apps.has(app.eid)) return
    apps.set(app.eid, app)
    return true
  }
  let destination: ReturnType<Watching['machine']> | undefined
  let eligible = (step: Activity) =>
    auth.via == 'oauth' && step.agent.toLowerCase() != 'yak' && !step.operator
  let goingTo = (app: App) => destination ??= host.machine(app.space)
  let relay = (step: Activity, app: App) => {
    if (!eligible(step)) return
    background(
      goingTo(app).then((at) => {
        if (!at) return
        let work = connectedWork(step, at.space)
        if (work) return relayWork(at.fetch, work)
      }).catch((error) => caught(error, { request: 'mcp activity relay' })),
    )
  }
  let delivery = async (
    step: Activity,
    app?: App,
  ): Promise<Delivery | undefined> => {
    if (!app || !eligible(step)) return
    let at = await goingTo(app)
    if (!at) return
    let work = connectedWork(step, at.space)
    if (work) {
      return { space: app.space, tunnel: at.tunnel, service: at.service, work }
    }
  }
  let app = (app: App) => {
    if (remember(app) && scoped && current && apps.size == 1) {
      relay(step(current), app)
    }
  }
  let on = (reach: Target[], rows: Bundle[]) => {
    let stores = new Set(
      rows.flatMap((row) => Object.values(row._stores ?? {})),
    )
    for (let target of reach) {
      if (stores.has(at(target.space, target.app))) remember(target.app)
    }
  }
  let link = (call: string, space: string, open: unknown) => {
    if (current?.call.entity.eid == call) linked = operatorLink(space, open)
  }
  let step = (invocation: Invocation, finished = false) => {
    let app = onlyApp()
    return {
      ...activity(
        invocation.call.entity.eid,
        invocation.started,
        agent,
        bound,
        invocation.tool ?? named(),
        (invocation.call.call as { args?: Record<string, unknown> })?.args,
        finished,
      ),
      ...machine ? { machine } : {},
      ...app ? { app: { id: app.eid, name: app.slug } } : {},
    }
  }
  let start = (invocation: Invocation) => {
    let row = step(invocation)
    current = invocation
    return row
  }
  let settled = (
    invocation: Invocation,
    result: Outcome,
    reach: Target[] = [],
  ) => {
    if (result.state == 'returned' && !apps.size && reach.length) {
      on(reach, result.answer)
    }
    let row = step(invocation, result.state == 'returned')
    let start = linked && result.state == 'returned'
      ? withOperator(row, auth.person, connection, linked)
      : row
    if (start.operator) delete start.app
    let value =
      (result.state == 'returned'
        ? result.answer.find((row) =>
          (row.output as { source?: string })?.source == start.id
        )?.output
        : undefined) as
          | { value?: { running?: boolean; status?: string } }
          | undefined
    let status = value?.value?.status
    let chat = start.tool == 'operator_chat' || start.tool == 'operator_run'
    let accepted = value?.value?.running === true ||
      chat && ['empty', 'pending', 'running'].includes(status ?? '') ||
      ['conversation_start', 'conversation_send'].includes(start.tool)
    let failure = result.state == 'refused'
      ? 'refused' as const
      : result.state == 'failed' || chat && status == 'failed'
      ? 'failed' as const
      : undefined
    let outcome = result.state == 'refused'
      ? refusedActivity(result.code)
      : failure == 'failed'
      ? 'Failed'
      : result.state == 'accepted' || result.state == 'returned' && accepted
      ? 'Accepted'
      : result.state == 'returned'
      ? answerActivity(start.tool, result.answer)
      : 'Outcome unavailable'
    let finished = { ...start, ended: Date.now(), outcome, failure }
    background(
      delivery(finished, onlyApp()).catch((error) => {
        caught(error, { request: 'mcp activity destination' })
        return undefined
      }).then((to) => host.finished(finished, to))
        .catch((error) => caught(error, { request: 'mcp activity finish' })),
    )
  }
  return { bound, link, start, settled, app }
}

export let early = (
  observation: Observing | undefined,
  outcome: Outcome,
): void => {
  observation?.settled({
    call: { entity: { eid: mint() } },
    started: Date.now(),
  }, outcome)
}
