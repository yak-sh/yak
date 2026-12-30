// An Operator's tools run apart from a turn of its own: the call a wake makes,
// what another model working for the person is offered, and an act they
// approved. Each runs through the person's tools as they stand when it runs.
import { outputView } from '@yaks/context'
import { keepResult } from '@yaks/context/kept-result'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { reach, type Tool, topOf } from '@yaks/session'
import { CallError, runner as toolRunner } from '@yaks/tools'
import { refuse } from '@yaks/tools/arguments'
import { caught } from '@yaks/workerd/defects'
import type { Directory } from '@yaks/directory/directory'
import type { Space } from '@yaks/platform/directory-types'
import { type Listens, usingOf } from './operator-listening.ts'
import type { Ask, Asker } from './operator-working.ts'
import type { OperatorStore } from './operator-store.ts'

/** An Operator's tools as others run them. */
export type Offers = {
  /** what runs a wake's call, as a call of its occurrence */
  runner: (
    occurrence: string,
    ask: Ask,
  ) => Promise<ReturnType<typeof toolRunner>>
  /** starts a wake's helper on its brief, once */
  helper: (
    session: string,
    ask: Ask,
    brief: string,
    heard?: boolean,
  ) => Promise<void>
  /** what another model working for the person may call */
  tools: (held: Asker, space: Space, confirm?: string) => Promise<{
    tools: Pick<Tool, 'name' | 'description' | 'parameters'>[]
    run: (name: string, args: Comp) => Promise<string>
  }>
  /** runs an approved act, answering what it said */
  approved: (
    act: { session: string; tool: string; args: Comp; why?: string },
    by: { who: string | null; space: string },
  ) => Promise<string>
}

/** What the host lends for its tools to be run. */
export type Lent = {
  store: OperatorStore
  dir: () => Pick<Directory, 'at'>
  /** the tools a session holds now; `approved` acts ask nothing again */
  roster: (
    session: string,
    o?: { confirm?: string; approved?: boolean },
  ) => Promise<Tool[]>
  listens: Pick<Listens, 'conversing' | 'readying' | 'started'>
  /** who claims the calls it runs, and whether another claimant is gone */
  me: string
  gone: (holder: string) => boolean | Promise<boolean>
  /** a session moved */
  tell?: (session: string) => void
}

/** The input a wake's helper starts from. */
export let helperInput = (occurrence: string): string =>
  derivedEid(`operator-work-helper|${occurrence}`)

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

/** Bookkeeping belongs to the invocation's agent and session as much as its
 * calls do. Direct provenance also keeps visibility independent of nesting. */
export let recorded = (g: Graph, session: string, space: string): Graph => {
  let owned = (bundles: Bundle[]) =>
    bundles.map((b) =>
      b.tool ? b : { ...b, $actor: b.$actor ?? { by: space, via: session } }
    )
  return {
    ...g,
    apply: (bundles, opts) => g.apply(owned(bundles), opts),
    admit: (bundles, opts) => g.admit(owned(bundles), opts),
  }
}

/** What a caller other than a turn's own runner offers: the tools it holds. */
export let offerable = (tools: Tool[]): Tool[] =>
  tools.filter((t) => !t.withheld)

/** An Operator's tools as others run them, from what the host lends. */
export let offeringOf = ({
  store,
  dir,
  roster,
  listens,
  me,
  gone,
  tell,
}: Lent): Offers => {
  let { g } = store
  let { conversing, readying, started } = listens
  let runner: Offers['runner'] = async (occurrence, ask) => {
    let offered = offerable(await roster(occurrence))
    return toolRunner(recorded(g, occurrence, ask.space), {
      tools: offered.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.parameters,
        run: async (asked: Bundle): Promise<Bundle[]> => {
          let answer = await tool.run(
            comp(asked, 'call')?.args as Comp ?? {},
            {
              session: occurrence,
              call: asked,
              // What a turn's own call is given, never the whole transcript.
              entries: () => reach(g, occurrence, { call: true, bodies: true }),
            },
          )
          let call = asked.entity.eid
          return [{
            entity: { eid: '$answer' },
            content: {
              body: typeof answer == 'string' ? answer : answer.text,
            },
            ...typeof answer == 'string' ? {} : answer.with,
            output: {
              source: call,
              ...typeof answer == 'string'
                ? {}
                : comp(answer.with as Bundle, 'output'),
            },
          }]
        },
      })),
      owner: me,
      gone,
      report: (e) =>
        caught(e, { request: 'operator scheduled tool', run: occurrence }),
      otherwise: {
        name: 'unavailable',
        description: 'A scheduled tool that is no longer available.',
        run: () => {
          throw new Error(
            'Scheduled tool is no longer available to this person.',
          )
        },
      },
    })
  }
  let helper: Offers['helper'] = async (session, ask, brief, heard) => {
    let input = helperInput(session)
    if ((await g.get([input]))[0]) return
    let space = await dir().at(ask.space)
    if (!space || space.trashed) {
      throw refuse('missing', 'That space is gone.')
    }
    let selected = await readying(ask, space, undefined, undefined, true)
    await started(session, ask.person, space, ask.space)
    await g.apply([{
      entity: { eid: input },
      entry: { session, from: 'the system' },
      channel: { name: 'wake' },
      system: {},
      content: {
        body:
          `You are a scheduled helper. Do this work here and give a short report. Your report stays with this run and reaches nobody: when the person should hear something, tell them yourself with notification_send.\n\n${brief}`,
      },
      ...heard ? { heard: {} } : {},
      using: usingOf(selected.model, selected.provider),
      $actor: { by: ask.space, via: session },
    }], { trusted: true })
    tell?.(session)
  }
  // What another model working for the person is offered (a call's backend
  // on OpenAI's side, operator-calls.ts): the tools their conversation is
  // offered, through their reach in the space, each run as a call of that
  // conversation. Forking and starting helpers are the conversation's own,
  // so they are left out. What a call's answer brought from someone else
  // (`heard`) is kept for the rest of the call, so a privileged act after it
  // waits for the person's tap (./operator-steering.ts `steering`).
  let tools: Offers['tools'] = async (held, space, confirm) => {
    let { session, fresh } = await conversing(held, space)
    if (fresh) await g.apply([fresh], { trusted: true })
    let offered = offerable(await roster(session, { confirm }))
      .filter((t) => t.name != 'spawn' && t.name != 'fork')
    let named = new Map(offered.map((t) => [t.name, t]))
    let heard: Bundle[] = []
    return {
      tools: offered.map(({ name, description, parameters }) => ({
        name,
        description,
        parameters,
      })),
      run: async (name, args) => {
        let tool = named.get(name)
        if (!tool) {
          throw new CallError('tool', `There is no tool called ${name}.`)
        }
        let call = {
          entity: { eid: crypto.randomUUID() },
          call: { to: name, args },
        }
        let told = await tool.run(args, {
          session,
          call,
          entries: () => Promise.resolve(heard),
        })
        let entry = {
          entity: call.entity,
          content: { body: typeof told == 'string' ? told : told.text },
          ...typeof told == 'string' ? {} : told.with,
        }
        if (typeof told != 'string' && told.with.heard) {
          heard.push({ entity: call.entity, heard: {} })
        }
        return outputView(
          g,
          entry,
          undefined,
          (value, source) => keepResult(g, value, source, held.person),
        )
      },
    }
  }

  let approved: Offers['approved'] = async (a, { who, space }) => {
    let session = a.session
    // An approver who never talked with the Operator has their
    // conversation begun to do it from.
    if (a.why == 'authority' && who) {
      let at = await dir().at(space)
      if (!at) throw new CallError('tool', 'That space is gone.')
      let begun = await conversing({ person: who }, at)
      if (begun.fresh) await g.apply([begun.fresh], { trusted: true })
      session = begun.session
    }
    let tool = offerable(await roster(session, { approved: true }))
      .find((t) => t.name == a.tool)
    if (!tool) {
      throw new CallError('tool', `${a.tool} is not theirs to use any more.`)
    }
    let call = {
      entity: { eid: crypto.randomUUID() },
      call: { to: a.tool, args: a.args },
    }
    let told = await tool.run(a.args, {
      session,
      call,
      entries: () => Promise.resolve([]),
    })
    tell?.(await topOf(g, a.session))
    return typeof told == 'string' ? told : told.text
  }
  return { runner, helper, tools, approved }
}
