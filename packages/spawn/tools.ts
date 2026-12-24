// The implementations of the tools declared with `tool: true` in
// ./vocab.json, exported as `@yaks/spawn/tools`: hand an agent a task, and
// stop it.
//
// Both write to the graph themselves. The child process does not exist until
// the transaction has committed, because ./effects.ts runs after the commit, so
// a tool that only returned the rows could not then watch what it started. A
// spawn returns the session's id or, with `wait`, how the run ended, read as
// `session_wait` reads it (@yaks/session/outcome).

import type { Bundle, Comp, Graph } from '@yaks/graph'
import { argsOf, who } from '@yaks/graph/call'
import { system } from '@yaks/fp'
import type { Runs } from '@yaks/graph/tools'
import { human } from '@yaks/id'
import { accountHome, type Runner } from '@yaks/model'
import { type Waiting, watched } from '@yaks/session/outcome'
import { cheaply } from '@yaks/session/low-risk'
import {
  actorOf,
  assign,
  type Choice,
  ENTRY,
  OUTPUT,
  SESSION,
  stopSaid,
} from '@yaks/session'
import { CallError } from '@yaks/tools/errors'
import {
  assigning,
  best,
  offeredTo,
  type ReadUsage,
  spentPlan,
} from '@yaks/session/accounts'
import { graded, spelling } from './asked.ts'
import { type Grade, WORK, type Work } from '@yaks/model/route'
import { adapters } from './adapters.ts'
import { type Lent, underChat } from './chat.ts'
import { taskText } from '@yaks/task/text'
import { importing } from '@yaks/fp/imports'
import {
  NATIVE_SUBSCRIPTIONS,
  subscriptionUsing,
} from '@yaks/session/subscription'
import { runs as machineRuns } from './machines.ts'

/** What config can set for these tools: how a spawn asked to wait waits, and
 * what the host settles for a run that reports to a chat (./chat.ts), and what
 * it keeps on the session of any other, such as whom it works for. */
export type Options = Waiting & {
  chats?: Lent
  session?: Record<string, Comp | null>
}

/** What these tools are given: the open graph, and the signal that aborts
 * when the process answering them starts to stop. */
export type Host = { graph: Graph; stopping?: AbortSignal }

let uuid = () => crypto.randomUUID() as string
let str = (v: unknown): string => v == null ? '' : String(v)

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

// An explicit model with no named provider is still an override.
/** Whether a provider is an outside agent's command line, which a spawn
 * naming it runs as a process instead of in the native harness: one whose
 * transport is a process and which names the CLI it speaks (`api`). */
export let cliOf = (provider: Comp | undefined): boolean =>
  provider?.transport == 'process' && !!provider.api

let automatic = async (
  g: Graph,
  ask: { model: string; work: Work; realtime?: boolean },
  now: number,
  defaultCodex?: string,
) => {
  let providers = await g.read('.provider.transport=process .fields=provider')
  let eligible = await Promise.all(providers.map(async (row) => {
    let p = comp(row, 'provider')!
    let cli = str(p.name)
    if (p.machine || p.recorded || adapters[cli]?.account !== cli) return []
    let takes = p.work as string[] | undefined
    if (takes && !takes.includes(ask.work)) return []
    let serves = await spelling(g, row.entity.eid, ask.model) != null
    if (!serves) return []
    return offeredTo(g, cli, now, defaultCodex)
  }))
  let accounts = eligible.flat()
  let choice = await best(g, accounts, now, readUsage, ask.realtime)
  if (!choice) {
    throw new CallError(
      'provider',
      'no local CLI account is available for this model; name a provider or offer an account',
    )
  }
  if (choice.full) throw new CallError('account', spentPlan(choice))
  let row = accounts.find((b) => b.entity.eid == choice.eid)!
  return { provider: str(comp(row, 'account')?.provider), account: choice.eid }
}

// The disk and the environment are a box's. A host with neither (yaks.app's
// connector, which runs these tools for the sessions a developer's machine
// takes, ./machines.ts) never reads a log left on disk or an account's
// directory, so they are loaded where they are read.
let box = (): Promise<{
  disk: typeof import('@yaks/file/io')
  env: typeof import('@yaks/process/env')['env']
}> =>
  Promise.all([
    importing(import.meta.resolve('@yaks/file/io')),
    importing(import.meta.resolve('@yaks/process/env')),
  ]).then(([disk, { env }]) => ({ disk, env }))

let readUsage: ReadUsage = async (g) => {
  let { cached } = await importing(import.meta.resolve('@yaks/session/usage'))
  return cached(g)
}

// The task a spawn files itself, where its call describes the work instead of
// naming a task. It is written with the run, so a refused start files nothing.
let filing = (args: Record<string, unknown>): Bundle | undefined => {
  let title = str(args.title).trim()
  if (args.task) {
    if (title || args.body != null || args.project != null) {
      throw new CallError(
        'task',
        'name a task, or give a title, body and project to file one, not both',
      )
    }
    return
  }
  if (!title) {
    throw new CallError('task', 'name a task, or give a title to file one')
  }
  let body = [args.body, args.instruction].map((v) => str(v).trim())
    .filter(Boolean).join('\n\n')
  return {
    entity: { eid: uuid() },
    task: {},
    doc: taskText(title, body || undefined),
    ...args.project ? { filed: { project: args.project } } : {},
  }
}

let one = async (g: Graph, eid: string): Promise<Bundle | undefined> =>
  (await g.get([eid]))[0]

// A tool's text answer, as a row: its own entity, recording which call it came
// from. Every tool here answers in this shape.
let said = (call: Bundle, body: string): Bundle => ({
  entity: { eid: uuid() },
  content: { body },
  [OUTPUT]: { source: call.entity.eid },
})

export let runs = (
  host: Pick<Host, 'stopping'> = {},
  options: Options = {},
): Runs => {
  // The account a spawn names, by its row, its directory or the directory's
  // name (`.claude-teams`), which must be one offered to its provider's CLI.
  let named = async (
    graph: Graph,
    said: string,
    cli: string,
  ): Promise<string> => {
    let home = (await box()).env.get('HOME')
    let dir = home ? said.replace(/^~(?=\/|$)/, home) : said
    let rows = await offeredTo(graph, cli)
    let found = rows.find((b) => {
      let at = str(comp(b, 'account')?.home)
      return b.entity.eid == said || at == dir ||
        at.slice(at.lastIndexOf('/') + 1) == said
    })
    if (found) return found.entity.eid
    let kept = rows.map((b) => str(comp(b, 'account')?.home)).join(', ')
    throw new CallError(
      'account',
      `${said} names no account offered to ${cli}` +
        (kept ? `; it is offered ${kept}` : ''),
    )
  }

  return {
    ...machineRuns(),
    session_spawn: async (call, graph): Promise<Bundle[]> => {
      // The task, the provider and the model arrive as the eids they name,
      // each already found to be one (@yaks/tools resolves every declared
      // reference); what is left to ask is whether this provider serves this
      // model.
      let args = argsOf(call)
      if (args.chat) {
        let { text, ...value } = await underChat(graph, args, options.chats)
        let ended = args.wait
          ? '\n' + await watched(graph, value.session, args.timeout, {
            ...options,
            stopping: host.stopping,
          })
          : ''
        let answer = said(call, text + ended)
        return [{ ...answer, [OUTPUT]: { ...answer[OUTPUT] as Comp, value } }]
      }
      for (let name of ['report', 'machine']) {
        if (args[name] != null) {
          throw new CallError('chat', `name the chat with ${name}`)
        }
      }
      let filed = filing(args)
      let task = filed?.entity.eid ?? str(args.task)
      let provider = str(args.provider)
      let model = str(args.model)
      let persona = str(args.persona)
      let on = filed ?? (await one(graph, task))!
      if (provider && model && await spelling(graph, provider, model) == null) {
        throw new CallError(
          'model',
          `${str(args.provider)} does not serve ${str(args.model)}`,
        )
      }
      // Where the agent runs is not how it was started: every spawn runs in
      // the native harness, on a subscription the harness reaches itself
      // (`claude`, `codex`) or any provider it serves, unless it names an
      // outside agent's command line, a provider that names the CLI it
      // speaks (`provider{transport: process, api}`: `claude-code`,
      // `codex-cli`, `grok`…), which runs as a process (./run.ts).
      let served = provider
        ? comp(await one(graph, provider), 'provider')
        : undefined
      let outside = cliOf(served)
      let effort = str(args.effort)
      let work = (str(args.work) || 'code') as Work
      let grade = (str(args.tier) || str(args.grade) || WORK[work]) as Grade
      let routed = !provider && !model
      let cli = str(served?.api ?? served?.name)
      let trial = routed && !args.tier && !args.grade && !args.work &&
          !args.effort && args.force !== true
        ? await cheaply(graph, task, Date.now())
        : undefined
      let parent = str(comp(call, ENTRY)?.session) || str(who(call)?.via)
      let owner = parent ? await one(graph, parent) : undefined
      // A session starting a child cannot make it realtime with force.
      let realtime = args.force === true && !owner?.session
      let speaker = owner?.session ? await actorOf(graph, parent) : undefined
      let choose = async (): Promise<Choice> => {
        // A host that lends chats has no subscription here to choose. A run
        // already on the task was told to carry on before this is asked.
        if (options.chats && !provider) {
          throw new CallError(
            'chat',
            'name the chat the run reports to, or a provider to run it',
          )
        }
        if (!provider && args.account != null) {
          throw new CallError(
            'provider',
            'name the provider when naming an account',
          )
        }
        let account = args.account == null
          ? undefined
          : await named(graph, str(args.account), cli)
        let now = system.now()
        let why: unknown
        if (trial) {
          provider = str(trial.using.provider)
          model = str(trial.using.model)
          effort = str(trial.using.effort)
        } else if (routed) {
          let { env } = await box()
          let { using, spent } = await subscriptionUsing(
            graph,
            { grade, work, ...realtime ? { realtime } : {} },
            NATIVE_SUBSCRIPTIONS,
            now,
            readUsage,
            (runner) => accountHome(runner as Runner, env.get),
          )
          if (!using) throw new CallError('account', spent!)
          provider = str(using.provider)
          model = str(using.model)
          account = str(using.account)
          why = using.why
        } else if (!provider) {
          let { env } = await box()
          let choice = await automatic(
            graph,
            { model, work, realtime },
            now,
            accountHome('codex', env.get),
          )
          provider = choice.provider
          account = choice.account
        } else if (
          !served?.machine && !served?.recorded && adapters[cli]?.account
        ) {
          let defaultCodex = cli == 'codex'
            ? accountHome('codex', (await box()).env.get)
            : undefined
          let rows = await offeredTo(graph, cli, now, defaultCodex)
          let choice = await best(
            graph,
            account ? rows.filter((b) => b.entity.eid == account) : rows,
            now,
            readUsage,
            realtime,
          )
          if (choice?.full) throw new CallError('account', spentPlan(choice))
          account = choice?.eid ?? account
          if (!account && adapters[cli]?.offeredOnly) {
            throw new CallError(
              'account',
              `no ${cli} account is offered to spawns, so none starts: offer ` +
                'one (`account{offered: true}`) first',
            )
          }
        }
        // Work names a grade, and the provider runs its newest model of it;
        // a provider that grades none of its models runs its own default.
        if (!model) {
          model = (await graded(graph, provider, grade, work))?.model ?? ''
        }
        return {
          using: {
            provider,
            ...trial ? { only: true } : routed ? { grade, work, why } : {},
            ...(model ? { model } : {}),
            ...(effort ? { effort } : {}),
            ...(account ? { account } : {}),
            ...realtime ? { realtime } : {},
          },
          session: {
            ...options.session,
            [SESSION]: {
              source: call.entity.eid,
              operator: false,
              ...(persona ? { persona } : {}),
              // A native run is no child of its starter's, so it speaks as
              // its starter does where it wears no persona of its own.
              ...(!outside && !persona && speaker ? { actor: speaker } : {}),
            },
            // A native run reports to whoever started it as a run of a
            // command line does, on its task and by knock (@yaks/session
            // `finished`), never as a harness child, whose report would be
            // written into a starter that may be an outside agent.
            ...outside ? {} : { native: {} },
            ...trial ? { bakeoff: { task } } : {},
            ...outside && owner?.session
              ? {
                spawned: {
                  parent,
                  ...call.entry ? { call: call.entity.eid } : {},
                },
              }
              : {},
          },
          rows: trial ? [trial.mark] : [],
        }
      }
      let { session, carried } = await assign(graph, {
        session: uuid(),
        task: on,
        files: !!filed,
        // Words sent beside a task are kept on it; a filed one has them.
        words: filed ? '' : str(args.instruction).trim(),
        from: (args.from ?? []) as string[],
        parent: parent || undefined,
        actor: who(call),
        spend: args,
        carry: true,
        // The account is picked and taken in one turn, so two starts never
        // both take the last room on one.
        turn: (work) => assigning(graph, work),
        choose,
      })
      let id = human(graph.vocab)
      let name = id((await one(graph, session))!)
      let line = carried
        ? `${name} carries on ${id(on)}: it was told to, on its own ` +
          'provider, and no second run started'
        : filed
        ? `${name} spawned on ${id((await one(graph, task))!)}`
        : `${name} spawned`
      if (!args.wait) return [said(call, line)]
      let ended = await watched(graph, session, args.timeout, {
        ...options,
        stopping: host.stopping,
      })
      return [said(call, carried || filed ? `${line}\n${ended}` : ended)]
    },

    session_stop: async (call, graph): Promise<Bundle[]> => [
      said(
        call,
        await stopSaid(graph, str(argsOf(call).session), who(call) ?? {}),
      ),
    ],
  }
}
