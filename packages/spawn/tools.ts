// The implementations of the tools declared with `tool: true` in
// ./vocab.json, exported as `@yaks/spawn/tools`: hand an agent a task, stop it,
// wait for it to finish, and read what it has said so far.
//
// Spawn and stop write to the graph themselves. Wait and peek return rows for
// the tool runner to commit, but the child process does not exist until the
// transaction has committed, because ./effects.ts runs after the commit. So a
// tool that only returned the rows could not then watch what it started. This
// spawn call uses `graph.apply()`, signed as whoever asked, and returns the
// session's id — or, with `wait`, how the run ended. @yaks/process's `shell`
// tool works the same way, for the same reason.
//
// Waiting is polling. There is no separate notification channel: the wait asks
// the graph the same question a person would, only after committed data changes, until the run is over. Whether a run is over
// depends on what is behind the session — one with a `process` component ends
// when that process exits (a provider often prints its final event and then
// lingers, so its own `stop` entry does not mean the run ended), and one with
// no process ends when its transcript does.
//
// A timeout is not a kill. A run still going when the wait gives up is reported
// as still going and left alone; killing it is what `stop` is for.

import type { Bundle, Comp, Graph } from '@yaks/graph'
import { addressed, alive } from '@yaks/graph'
import { line } from '@yaks/query'
import { argsOf, who } from '@yaks/graph/call'
import { Stale } from '@yaks/graph/errors'
import { signed } from '@yaks/graph/provenance'
import { system } from '@yaks/fp'
import type { Runs } from '@yaks/graph/tools'
import { human } from '@yaks/id'
import { accountHome, type Runner } from '@yaks/model'
import { EXIT, PROCESS } from '@yaks/process/vocab'
import { cheaply } from '@yaks/session/low-risk'
import {
  actorOf,
  adding,
  ask,
  carrying,
  CONTENT,
  ENTRY,
  entryStatus,
  handing,
  opening,
  ordered,
  others,
  OUTPUT,
  parkedLine,
  receiptOf,
  reportOf,
  SESSION,
  sessionFor,
  sessionViews,
  spendAlerts,
  taking,
  unwait,
  usingOf,
} from '@yaks/session'
import { render } from '@yaks/text'
import { CallError } from '@yaks/tools/errors'
import { changes } from '@yaks/session/wait'
import {
  assigning,
  best,
  offeredTo,
  PLAN_SPENT,
  type ReadUsage,
  spentPlan,
} from '@yaks/session/accounts'
import { graded, spelling } from './asked.ts'
import { type Grade, WORK, type Work } from '@yaks/model/route'
import { adapters } from './adapters.ts'
import { linking } from '@yaks/edge'
import { taskText } from '@yaks/task/text'
import { quoted } from '@yaks/memory'
import { importing } from '@yaks/fp/imports'
import { ENDED, over } from './over.ts'
import {
  NATIVE_SUBSCRIPTIONS,
  subscriptionUsing,
} from '@yaks/session/subscription'
import { runs as machineRuns } from './machines.ts'

/** What config can set for these tools. */
export type Options = {
  /** how often a wait re-reads the graph (ms, default 1000) */
  poll?: number
  /** how long a wait runs before it reports "still going" (default `30m`) */
  timeout?: string
  /** how many entries a peek shows (default 40) */
  lines?: number
}

/** What these tools are given: the open graph, and the signal that aborts
 * when the process answering them starts to stop. */
export type Host = { graph: Graph; stopping?: AbortSignal }

let uuid = () => crypto.randomUUID() as string
let str = (v: unknown): string => v == null ? '' : String(v)

// How much of an entry a peek shows: what a session answered stays readable
// whole, and any other entry (an input that carries a whole persona, a tool's
// result) is a few lines that name the entry holding the rest.
let PREVIEW = {
  output: { maxChars: 16_384 },
  other: { maxLines: 4, maxChars: 480 },
}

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

/**
 * A duration written the way a person writes one: `45m`, `2h`, or bare
 * seconds.
 *
 * ```ts
 * import { every } from '@yaks/spawn/tools'
 *
 * every('45m', 0) // 2700000
 * every('', 1000) // 1000
 * ```
 */
export let every = (said: unknown, dflt: number): number => {
  let raw = str(said).trim()
  if (!raw) return dflt
  let scale = ({ s: 1, m: 60, h: 3600 } as Record<string, number>)[
    raw.slice(-1)
  ] ?? 1
  let n = Number(raw.replace(/[smh]$/, ''))
  if (!Number.isFinite(n) || n < 0) {
    throw new CallError(
      'duration',
      `not a duration: ${raw} — say 45m, 2h, or seconds`,
    )
  }
  return Math.round(n * scale * 1000)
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

let recent = async (graph: Graph, session: string, limit: number) =>
  ordered(
    await graph.read(
      line`.${ENTRY}.session=${session}&.order=-entry.seq&.limit=${limit}&*`,
    ),
  )

// The session this call names, refused where the id is something else: a wait
// on a task is a wait that would never end.
let sessionAt = async (call: Bundle, graph: Graph): Promise<Bundle> => {
  let said = str(argsOf(call).session)
  let row = await sessionFor(graph, said)
  if (!row) throw new CallError('session', `not a session: ${said}`)
  return row
}

let knockTargets = (row: Bundle): string[] => {
  let knock = comp(row, 'knock')
  return [knock?.target, knock?.about].filter((v) => typeof v == 'string')
}

let relatedSessions = async (graph: Graph, row: Bundle): Promise<string[]> => {
  let { vocab } = graph
  let targets = knockTargets(row)
  let tasks = targets.length
    ? await graph.read(line`.eid=${targets} .task ?claim ?created`)
    : []
  let ids = [
    ...new Set(
      [row, ...tasks].flatMap((b) =>
        vocab.refProps().map(([c, p]) => comp(b, c)?.[p])
      ).filter((v) => typeof v == 'string'),
    ),
  ]
  if (!ids.length) return []
  let sessions = await graph.read(line`.eid=${ids} .session .fields=entity`)
  return sessions.map(human(vocab)).sort()
}

let peekAt = async (call: Bundle, graph: Graph): Promise<Bundle> => {
  let id = str(argsOf(call).session)
  let session = await sessionFor(graph, id)
  if (session) return session
  let [eid] = await addressed(graph, [id])
  let row = await one(graph, eid)
  let hint = 'Pass an S- session id.'
  if (!alive(row)) {
    throw new CallError('session', `not a session: ${id}. ${hint}`)
  }
  let name = human(graph.vocab)(row)
  let kind = row.knock ? 'knock' : graph.vocab.kindOf(row)
  let article = /^[aeiou]/.test(kind) ? 'an' : 'a'
  let related = await relatedSessions(graph, row)
  throw new CallError(
    'session',
    `not a session: ${name} is ${article} ${kind}. ` +
      (related.length ? `Related sessions: ${related.join(', ')}. ` : '') +
      hint,
  )
}

// A tool's text answer, as a row: its own entity, recording which call it came
// from. Every tool here answers in this shape.
let said = (call: Bundle, body: string): Bundle => ({
  entity: { eid: uuid() },
  content: { body },
  [OUTPUT]: { source: call.entity.eid },
})

/** A session's own account of itself: the brief it wrote if there is one,
 * otherwise the last thing it said. */
export let briefOf = reportOf

// Before final import receipts existed, an ended run's log was removed only
// after import. Those historical transcripts remain waitable after cleanup.
let cleaned = async (graph: Graph, row: Bundle, status: string) => {
  if (!row.process || !row.exit || !ENDED.has(status)) return false
  let file = comp(row, SESSION)?.transcript
  if (!file) return false
  let [source] = await graph.get([String(file)], ['file'])
  let path = comp(source, 'file')?.path
  if (typeof path != 'string' || !path.endsWith('.out')) return false
  let { disk } = await box()
  try {
    await disk.stat(path)
    return false
  } catch (error) {
    if (error instanceof disk.errors.NotFound) return true
    throw error
  }
}

export let runs = (
  host: Pick<Host, 'stopping'> = {},
  options: Options = {},
): Runs => {
  let beat = Number(options.poll ?? 1000)
  let patience = (said: unknown) =>
    every(said, every(options.timeout, 30 * 60_000))
  let lines = (said: unknown) => {
    let n = Number(said ?? options.lines ?? 40)
    if (!Number.isSafeInteger(n) || n < 1) {
      throw new CallError('lines', 'lines must be a positive integer')
    }
    return Math.min(n, 256)
  }

  // How a run ended, in a form a person reads: where it stands, the exit code
  // it ended on, and its own account of itself.
  let ending = async (
    graph: Graph,
    row: Bundle,
    status: string,
  ): Promise<string> => {
    let code = comp(row, EXIT)?.code
    let stands = await parkedLine(graph, row.entity.eid, row) ?? status
    let head = `${human(graph.vocab)(row)} — ${stands}` +
      (code == null ? '' : `, exited ${code}`)
    let receipt = status == 'failed' && await receiptOf(graph, row.entity.eid)
    let end = receipt && await one(graph, receipt.entity.eid)
    let why = end && comp(end, 'failed')?.reason == PLAN_SPENT &&
      comp(end, 'content')?.body
    let brief = await briefOf(graph, row)
    return [head, why, brief != why && brief].filter(Boolean).join('\n')
  }

  // Re-read only when the committed revision changes, until the run is over,
  // the patience runs out, or the process answering it starts to stop, which
  // answers now rather than holding that stop: the caller asks again, of
  // whichever process answers next.
  let watched = async (
    graph: Graph,
    session: string,
    timeout: number,
  ): Promise<string> => {
    for await (
      let done of changes(graph, {
        every: beat,
        timeout,
        signal: host.stopping,
      })
    ) {
      let row = (await one(graph, session))!
      let status = await entryStatus(graph, session)
      if (
        await over(graph, row, status) || await cleaned(graph, row, status)
      ) {
        return await ending(graph, row, status)
      }
      let still = `${human(graph.vocab)(row)} — ${status}, still running`
      if (host.stopping?.aborted) {
        return `${still}; this server is stopping, so wait again`
      }
      if (done) {
        return `${still} after ${Math.round(timeout / 1000)}s`
      }
    }
    throw new Error('wait ended without a final read')
  }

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
      // A run already on this task gets the instruction: a new one would be a
      // second writer. Only the run starting under the write refuses it, and
      // it is then still the run on this task.
      let name = human(graph.vocab)(on)
      // The words the instruction comes from are linked from the entry that
      // hands it over (`from`), and rendered in it: the entry is what the run
      // reads.
      let from = (args.from ?? []) as string[]
      let words = await quoted(graph, from)
      // Words sent beside the task, as callers did before, are kept on it.
      let extra = filed ? '' : str(args.instruction).trim()
      let handed = async (): Promise<string | undefined> => {
        let run = await carrying(graph, task)
        if (!run) return
        let input = uuid()
        try {
          await graph.apply(
            signed(
              [
                ...await handing(
                  graph,
                  run,
                  task,
                  [extra || `Carry on with ${name}.`, words]
                    .filter(Boolean).join('\n\n'),
                  { eid: input },
                ),
                ...linking(input, 'cites', from),
                // Said to the run above already, so it knocks nobody.
                ...extra && graph.vocab.comp('comment') &&
                    graph.vocab.comp('knock') && graph.vocab.comp('notified')
                  ? [{
                    ...ask(run, task, extra, who(call)?.via ?? who(call)?.by),
                    notified: {},
                  }]
                  : [],
              ],
              who(call),
            ),
          )
          return run
        } catch (err) {
          if (!(err instanceof Stale)) throw err
          return await handed()
        }
      }
      let run = filed ? undefined : await handed()
      if (run) {
        let rows = await spendAlerts(graph, run, who(call), args)
        if (rows.length) await graph.apply(rows)
        let line =
          `${
            human(graph.vocab)((await one(graph, run))!)
          } carries on ${name}: it was told to, on its own provider, ` +
          'and no second run started'
        return [said(
          call,
          args.wait
            ? `${line}\n${await watched(graph, run, patience(args.timeout))}`
            : line,
        )]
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
      if (!provider && args.account != null) {
        throw new CallError(
          'provider',
          'name the provider when naming an account',
        )
      }
      let effort = str(args.effort)
      let work = (str(args.work) || 'code') as Work
      let grade = (str(args.tier) || str(args.grade) || WORK[work]) as Grade
      let routed = !provider && !model
      let cli = str(served?.api ?? served?.name)
      let account = args.account == null
        ? undefined
        : await named(graph, str(args.account), cli)
      let trial = routed && !args.tier && !args.grade && !args.work &&
          !args.effort && args.force !== true
        ? await cheaply(graph, task, Date.now())
        : undefined
      let session = uuid()
      let parent = str(comp(call, ENTRY)?.session) || str(who(call)?.via)
      let owner = parent ? await one(graph, parent) : undefined
      // A session starting a child cannot make it realtime with force.
      let realtime = args.force === true && !owner?.session
      let speaker = owner?.session ? await actorOf(graph, parent) : undefined
      // Snapshot the task body into the request: the task is the brief, even
      // for a provider that has no graph tools in its own context. Every ask
      // already made of its work comes with it (@yaks/session ./asks.ts), so
      // a new run does not undo what an earlier one was told.
      let kept = extra ? adding(on, extra) : undefined
      let instruction = [
        ...await opening(graph, [kept?.task ?? on]),
        await others(graph, task, parent || undefined),
        words,
      ].filter(Boolean).join('\n\n')
      let brief = uuid()
      // The request, plus the lease recording who is doing the work. The
      // lease is guarded, so handing an agent work a run still going holds
      // rejects the whole transaction rather than starting a second run on
      // it. A run that came to rest hands it over (@yaks/session `taking`).
      await assigning(graph, async () => {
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
        let alerts = await spendAlerts(graph, session, who(call), args)
        await graph.apply(
          signed([
            ...alerts,
            ...filed ? [filed, ...linking(task, 'cites', from)] : [],
            {
              entity: { eid: session },
              [SESSION]: {
                source: call.entity.eid,
                task,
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
            {
              entity: { eid: brief },
              [ENTRY]: { session },
              [CONTENT]: { body: instruction },
              using: {
                provider,
                ...trial ? { only: true } : routed ? { grade, work, why } : {},
                ...(model ? { model } : {}),
                ...(effort ? { effort } : {}),
                ...(account ? { account } : {}),
                ...realtime ? { realtime } : {},
              },
            },
            ...kept ? [kept.edit] : [],
            await taking(graph, task, session),
            ...trial ? [trial.mark] : [],
            ...linking(brief, 'cites', from),
          ], who(call)),
          // A handoff of a claim is a trusted write.
          { trusted: true },
        )
      })
      let id = human(graph.vocab)
      let spawned = `${id((await one(graph, session))!)} spawned`
      if (filed) spawned += ` on ${id((await one(graph, task))!)}`
      if (!args.wait) return [said(call, spawned)]
      let ended = await watched(graph, session, patience(args.timeout))
      return [said(call, filed ? `${spawned}\n${ended}` : ended)]
    },

    session_wait: async (call, graph): Promise<Bundle[]> => {
      let args = argsOf(call)
      let row = await sessionAt(call, graph)
      return [said(
        call,
        await watched(graph, row.entity.eid, patience(args.timeout)),
      )]
    },

    session_stop: async (call, graph): Promise<Bundle[]> => {
      let row = await sessionAt(call, graph)
      let name = human(graph.vocab)(row)
      if (row.stop) return [said(call, `${name} already asked to stop`)]
      let managed = !!row[PROCESS]
      if (!managed) {
        if (await entryStatus(graph, row.entity.eid) == 'stopped') {
          return [said(call, `${name} already stopped`)]
        }
        let using = await usingOf(graph, row.entity.eid)
        let provider = await one(graph, str(using?.provider))
        managed = !row.native &&
          comp(provider, 'provider')?.transport == 'process'
      }
      // A run stopped never resumes, so its wait on budget goes with it.
      await graph.apply(signed([{
        entity: { eid: managed ? row.entity.eid : uuid() },
        ...managed ? {} : { entry: { session: row.entity.eid } },
        stop: {},
      }, ...await unwait(graph, row.entity.eid)], who(call)))
      return [said(call, `${name} asked to stop`)]
    },

    session_peek: async (call, graph): Promise<Bundle[]> => {
      let args = argsOf(call)
      let row = await peekAt(call, graph)
      let shown = await recent(graph, row.entity.eid, lines(args.lines))
      let status = await parkedLine(graph, row.entity.eid, row) ??
        (str(comp(row, SESSION)?.status) ||
          await entryStatus(graph, row.entity.eid))
      return [said(
        call,
        [
          `${human(graph.vocab)(row)} — ${status}`,
          ...shown.map((b) =>
            render(sessionViews, b, 'Line', graph.vocab, {
              full: true,
              ...OUTPUT in b ? PREVIEW.output : PREVIEW.other,
            }, 'plain')
              .trim()
          ),
        ].join('\n'),
      )]
    },
  }
}
