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
import { type Clock, system } from '@yaks/fp'
import type { Runs } from '@yaks/graph/tools'
import { human } from '@yaks/id'
import { accountHome, type Runner } from '@yaks/model'
import { type Waiting, watched } from '@yaks/session/outcome'
import { cheaply } from '@yaks/session/low-risk'
import {
  actorOf,
  assign,
  Bounced,
  type Choice,
  ENTRY,
  OUTPUT,
  OUTRANKED,
  queued,
  roomWait,
  SESSION,
  sooner,
  stopSaid,
  subscriptionLane,
  urgency,
  WAITS,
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
  clock?: Clock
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
  let row = accounts.find((b) => b.entity.eid == choice.eid)!
  return {
    provider: str(comp(row, 'account')?.provider),
    account: choice.eid,
    ...choice.full ? { spent: spentPlan(choice) } : {},
  }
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

// A repeat observes the durable request instead of giving it a new input
// (which would refresh its wait) or taking its claim a second time.
let waitingOn = async (g: Graph, task: string): Promise<string | undefined> => {
  if (!g.vocab.comp(WAITS)) return
  let [row] = await g.get([task], ['claim'])
  let session = comp(row, 'claim')?.session
  if (typeof session != 'string') return
  let [held] = await g.get([session], [WAITS])
  if (held?.[WAITS]) return session
}

let waitingLine = async (g: Graph, session: string, now: number) => {
  let waits = await queued(g, now)
  let mine = waits.find((w) => w.session == session)
  if (!mine) return
  let place = waits.filter((w) => w.lane == mine.lane).indexOf(mine) + 1
  let name = human(g.vocab)((await one(g, session))!)
  return `${name} queued for capacity (#${place} in ${mine.lane}): ${mine.reason}`
}

export let runs = (
  host: Pick<Host, 'stopping'> = {},
  options: Options = {},
): Runs => {
  let clock = options.clock ?? system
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
      // Another machine's providers: its own router turns the tier into a
      // model and an account as each step is asked.
      let far = served?.transport == 'machine'
      let effort = str(args.effort)
      let work = (str(args.work) || 'code') as Work
      let grade = (str(args.tier) || str(args.grade) || WORK[work]) as Grade
      let routed = !provider && !model
      let cli = str(served?.api ?? served?.name)
      let actor = who(call)
      let sessionId = uuid()
      let trial = routed && !args.tier && !args.grade && !args.work &&
          !args.effort && args.force !== true
        ? await cheaply(graph, task, clock.now())
        : undefined
      let parent = str(comp(call, ENTRY)?.session) || str(who(call)?.via)
      let owner = parent ? await one(graph, parent) : undefined
      // A person waits on what they start, and on what the operator's live
      // session starts for them. No other session can say one does.
      let asking = comp(owner, SESSION)
      let realtime = args.force === true &&
        (!asking || asking.operator === true)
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
        let now = clock.now()
        let why: unknown
        let waiting: Comp | undefined
        // Why the provider or model this call names has no room.
        let noRoom: string | undefined
        if (trial) {
          provider = str(trial.using.provider)
          model = str(trial.using.model)
          effort = str(trial.using.effort)
        } else if (routed) {
          let { env } = await box()
          let requested = { grade, work, ...realtime ? { realtime } : {} }
          let { using, spent, eligible } = await subscriptionUsing(
            graph,
            requested,
            NATIVE_SUBSCRIPTIONS,
            now,
            readUsage,
            (runner) => accountHome(runner as Runner, env.get),
          )
          if (
            !using &&
            (!eligible || !graph.vocab.comp(WAITS) ||
              args.force === true && realtime)
          ) {
            throw new CallError('account', spent!)
          }
          let lane = subscriptionLane(requested)
          let person = realtime || !!(actor?.by && graph.vocab.comp('person') &&
            (await graph.get([actor.by], ['person']))[0]?.person)
          let rank = urgency({ person, priority: comp(on, 'filed')?.priority })
          let self = { session: sessionId, urgency: rank, at: now }
          let ahead = !spent && (await queued(graph, now))
            .some((w) => w.lane == lane && sooner(w, self) < 0)
          if (spent || ahead) {
            waiting = roomWait({
              now,
              lane,
              urgency: rank,
              reason: spent ?? OUTRANKED,
            })
          }
          if (!waiting && using) {
            provider = str(using.provider)
            model = str(using.model)
            account = str(using.account)
            why = using.why
          }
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
          noRoom = choice.spent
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
          if (choice?.full) noRoom = spentPlan(choice)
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
        if (!model && provider && !far) {
          model = (await graded(graph, provider, grade, work))?.model ?? ''
          // A provider asked over HTTP has no default model of its own, so a
          // run naming none could never take a turn.
          if (!model && served?.transport == 'http') {
            throw new CallError(
              'model',
              `${str(served.name)} has no ${grade} model here: name the model`,
            )
          }
        }
        // A native run waits its turn on the provider it was asked for, as an
        // automatic one does. An outside agent's process has no step to wait
        // at, and a person who forced a start is told at once.
        if (noRoom) {
          if (outside || realtime || !model || !graph.vocab.comp(WAITS)) {
            throw new CallError('account', noRoom)
          }
          let person = !!(actor?.by && graph.vocab.comp('person') &&
            (await graph.get([actor.by], ['person']))[0]?.person)
          waiting = roomWait({
            now,
            lane: str(comp(await one(graph, model), 'model')?.name),
            urgency: urgency({ person, priority: comp(on, 'filed')?.priority }),
            reason: noRoom,
          })
        }
        return {
          using: {
            ...provider ? { provider } : {},
            // It asks this model alone, so its step waits (@yaks/session).
            ...trial || noRoom
              ? { only: true }
              : routed || far && !model
              ? { grade, work, ...why ? { why } : {} }
              : {},
            ...(model ? { model } : {}),
            ...(effort ? { effort } : {}),
            ...(account ? { account } : {}),
            ...realtime ? { realtime } : {},
          },
          session: {
            ...options.session,
            ...waiting ? { [WAITS]: waiting } : {},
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
      let start = () =>
        assign(graph, {
          session: sessionId,
          task: on,
          files: !!filed,
          // Words sent beside a task are kept on it; a filed one has them.
          words: filed ? '' : str(args.instruction).trim(),
          from: (args.from ?? []) as string[],
          parent: parent || undefined,
          actor,
          spend: args,
          carry: true,
          choose,
        })
      // Check the existing wait, pick room and commit the request in one turn.
      let { session, carried } = await assigning(graph, async () => {
        let waiting = !filed && await waitingOn(graph, task)
        if (waiting) return { session: waiting, carried: false }
        try {
          return await start()
        } catch (error) {
          // Another process may have committed this task's request first.
          if (error instanceof Bounced && !filed) {
            let waiting = await waitingOn(graph, task)
            if (waiting) return { session: waiting, carried: false }
          }
          throw error
        }
      })
      let id = human(graph.vocab)
      let name = id((await one(graph, session))!)
      let waiting = await waitingLine(graph, session, clock.now())
      let line = waiting
        ? waiting + (filed ? ` (on ${id((await one(graph, task))!)})` : '')
        : carried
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
      return [
        said(call, waiting || carried || filed ? `${line}\n${ended}` : ended),
      ]
    },

    session_stop: async (call, graph): Promise<Bundle[]> => [
      said(
        call,
        await stopSaid(graph, str(argsOf(call).session), who(call) ?? {}),
      ),
    ],
  }
}
