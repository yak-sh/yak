// What anybody may ask of a transcript: the tool implementations exported as
// `@yaks/session/tools` — the code behind the `tool: true` declarations in
// ./vocab.json.
//
// Two things live here. The lease is the pair every worker calls: take the lock
// on the thing you are about to work on, release it when you are done. The
// injection loop is the other, and it is the same idea one level up — a session
// starts by reading back what it was in the middle of, and ends by recording
// what it did and releasing what it held. `hooks install` is what makes a
// harness run those two at the right moments (./hooks.ts); the turns in
// between, the package's duty reads from the harness's own transcript file
// (./service.ts).
//
// What a session is told is computed rows, never prose and never recalled
// memories (D-155194). `session_context` returns what a hook needs: the
// transcript becomes an entity under the harness's own id for it, and what
// comes back is that entity's id, the work it holds a lock on, and the rows of
// each saved query its persona contains, run at the moment they are said. The
// hook runs at a session's start and again after each compaction, which is
// when a summary may have kept an id and dropped what became of it. There was
// a composed digest here — the owner's turns, a handoff, recalled memories,
// the standing goals — and it is gone (T-37707).
//
// A harness hands its event over as JSON on stdin, which reaches a tool as the
// `hook` argument (`yak session context --hook -`). Parsing it here is what
// keeps the harness's own JSON format out of everything else: one field is read
// from it, the session's own id, and a payload that is not JSON at all is no
// reason to fail — a hook that fails is a session that will not start.
//
// The third thing here is the two checks — tools whose verb is `check`, which
// is all a "doctor" command is (@yaks/tools ./check.ts).
//
// A lock outlives its holder. The duty (./service.ts) frees the locks whose
// holder is not a session in this graph, at the one moment there is a reliable
// answer — its process starting — so any lock the check finds appeared since then, and the
// board is misreporting who is working. The other half is the lock held by a
// transcript that ENDED: `stopped` or `failed` is a run nothing will resume,
// and its lock is a document nobody is editing that nobody else may edit.
// Neither is corruption, so both are `warn`; and a `settled` transcript is NOT
// one of them — a run between turns still holds what it holds (./reap.ts).
//
// A transcript stalls. `pending` means the model owes a turn and `running`
// means a model or a tool owes an answer; both are moments, not states to live
// in. One that has been waiting for hours means the runner died mid-turn, or
// the answer came back to a process that was gone — the transcript just stops,
// and nothing anywhere reports it. Both checks read the same rule everything
// else reads, ./status.ts, rather than a second copy of it, and neither reads a
// transcript whole: a status reads its newest part (./reach.ts), and a stall
// the newest line of each transcript owing something.

import type { Bundle, Comp, Graph } from '@yaks/graph'
import { argsOf, who } from '@yaks/graph/call'
import { Refused } from '@yaks/graph/errors'
import { TOMBSTONE } from '@yaks/graph/bundle'
import { identityEid } from '@yaks/graph/identity'
import { type Clock, system } from '@yaks/fp'
import { tailTextSync } from '@yaks/file/io'
import * as systemProcess from '@yaks/process/system'
import { gone, selfEid, store } from '@yaks/process'
import type { Runs } from '@yaks/graph/tools'
import { human } from '@yaks/id'
import { and, every, line as query, present, whole } from '@yaks/query'
import type { Finding } from '@yaks/tools'
import { fault } from '@yaks/api/refuse'
import { checked } from '@yaks/tools/check'
import { measure, measured } from '@yaks/tools/measurements'
import { valued } from '@yaks/tools/value'
import type { Vocab } from '@yaks/vocab'
import { CLAIM, SESSION } from './comp.ts'
import { sessionFor, spawning } from './who.ts'
import { marksOf } from './state.ts'
import { entryStatus, newestOf } from './reach.ts'
import { promptContext, promptHook } from './prompt.ts'
import type { Options as Reading } from './service.ts'
import type { Reach } from './send.ts'
import { listen, QUIET } from './listen.ts'
import { asksOn, asksSaid } from './asks.ts'
import { planWait, waitsOnPlans } from './plan-wait.ts'
import { spendAlerts, spendSaid } from './spend-alert.ts'
import { recentConnected } from './connected-standing.ts'

/** What a config file can set for this package: the checks' patience, and how
 * the duty reads transcripts (./service.ts). */
export type Options = Reading & {
  /** how long a transcript may be waiting on a turn or an answer before that
   * counts as a stall rather than work in progress (default 2 hours) */
  hours?: number
  /** who `session_send` may reach, lent by a host whose graph several people
   * share (./send.ts); any session of the graph where absent */
  reach?: Reach
}

let HOURS = 2
// What a transcript owes while it stalls: a turn, or an answer.
let OWING = ['pending', 'running']

// A run nothing will resume. `settled` is left out on purpose: it means
// nothing is outstanding, not that the session is over.
let ENDED = ['stopped', 'failed']

// What only some of these tools run is imported by the tool that runs it: a
// session's hooks start and end every Claude Code session on the box, and
// none of them reads the transcript cache, writes a harness's settings or asks
// whether a managed run waits on a task. The workspace's lazy-dynamic-imports
// (deno.json) is what keeps an import written here from loading at start.
let wake = () => import('./wake.ts')
let hooks = () => import('./hooks.ts')
let resume = () => import('./resume.ts')
let cache = () => import('./cache.ts')
let compaction = () => import('./compaction.ts')
let dropping = () => import('./dropping.ts')
let managing = () => import('./context-management.ts')
let service = () => import('./service.ts')
let personas = () => import('@yaks/persona')
let help = () => import('./help.ts')
let sending = () => import('./send.ts')

let str = (v: unknown): string => v == null ? '' : String(v)

/** What a hook payload says, where the command line did not: the session's
 * own id, the directory it started in, and the subagent the event is about,
 * when it is about one (Claude Code's `agent_id`). A payload that will not
 * parse says nothing, and does so quietly. */
export let hooked = (
  hook: unknown,
): { session: string; cwd: string; agent: string; wears: string } => {
  try {
    let said = JSON.parse(str(hook)) as {
      session_id?: unknown
      cwd?: unknown
      agent_id?: unknown
      agent_type?: unknown
    }
    return {
      session: str(said.session_id),
      cwd: str(said.cwd),
      agent: str(said.agent_id),
      wears: str(said.agent_type),
    }
  } catch {
    return { session: '', cwd: '', agent: '', wears: '' }
  }
}

// The session this call is about, exactly as the caller wrote it: the command
// line's argument, else the one in the hook payload. Resolving it is ./who.ts's
// job — an eid, a human-readable id, or the harness's own id for the run, which
// is the only one of the three that may not exist yet.
let idIn = (args: Record<string, unknown>): string =>
  str(args.session) || hooked(args.hook).session

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp

/** What an operator session is told so its owner's mail and knocks wake it. */
export let wakes = (id: string): string =>
  `Keep \`yak session listen --session ${id} --once\` running as a ` +
  `background command, and start it again each time it ends, so your ` +
  `owner's mail and knocks wake you. When it ends, its output is everything ` +
  `that was waiting, each item whole on one line. If it announces an ended ` +
  `predecessor, read the transcript entries it points to before the other items. Only the main session runs it. A fork handed part of the work never does; it reports to the main session.`

/** One entity as a person reads it: its id, its title where it has one, and
 * the answer where it is a decided question (@yaks/kernel `decided.choice`,
 * the chosen label or the words of a custom answer). */
export let line = (vocab: Vocab, b: Bundle): string => {
  let id = human(vocab)(b)
  let title = str(comp(b, 'doc').title)
  let choice = str(comp(b, 'decided').choice)
  return [id, title, choice && `answered: ${choice}`].filter(Boolean)
    .join(' — ')
}

/** One heading over the rows under it, each a {@link line} with the lines
 * `under` keeps for it beneath. */
let section = (
  vocab: Vocab,
  title: string,
  rows: Bundle[],
  under = new Map<string, string[]>(),
): string[] => [
  `## ${title}`,
  ...rows.length
    ? rows.flatMap((b) => [
      `- ${line(vocab, b)}`,
      ...under.get(b.entity.eid) ?? [],
    ])
    : ['nothing'],
]

// Under each held task, every ask on it so far (./asks.ts): a run resumed or
// compacted on it reads them again, not only the newest it heard.
let asksUnder = async (graph: Graph, held: Bundle[]) => {
  let on = await asksOn(graph, held.map((b) => b.entity.eid))
  return new Map(
    await Promise.all(
      [...on].map(async ([task, rows]) =>
        [task, [
          '  asked so far, oldest first:',
          ...await asksSaid(graph, rows, '  '),
        ]] as [string, string[]]
      ),
    ),
  )
}

/**
 * The saved queries a session is told the rows of, each as its title and its
 * rows: those its persona contains (@yaks/persona `queries`) and, for an
 * operator, those of the persona its project's operator wears
 * (`helper{persona}`, ./routine.ts), since an operator session wears its
 * checkout's common persona. Each query is run now, at delivery (M-4063), so
 * a compaction summary that kept an id as open is answered by what is.
 */
export let asked = async (
  graph: Graph,
  persona: string | undefined,
  operator: boolean,
): Promise<[string, Bundle[]][]> => {
  if (!persona || !graph.vocab.comp('board')) return []
  let { wearing, fold } = await personas()
  let wear = (eid: string) => wearing(graph, '', { persona: eid })
  let own = await wear(persona)
  let lead = operator && own
    ? str(
      comp(
        (await graph.get([str(comp(own.persona, 'persona').home)]))[0],
        'helper',
      ).persona,
    )
    : ''
  let theirs = lead && lead != persona ? await wear(lead) : undefined
  let worn = own && theirs ? fold(own, theirs) : own ?? theirs
  return await Promise.all((worn?.queries ?? []).map(async (b) => {
    let query = str(comp(b, 'board').query)
    let rows = query ? await graph.read(whole(query)) : []
    let title = str(comp(b, 'doc').title) || query
    return [title, await graph.get(rows.map((r) => r.entity.eid))] as [
      string,
      Bundle[],
    ]
  }))
}

// An eid a query may name: a `$alias` is a bundle the batch has yet to mint,
// and nothing in the graph refers to it.
let minted = (eid: string) => !eid.startsWith('$')

// A session's own account of itself, as the patch that records it.
let briefed = (eid: string, text: unknown): Bundle => ({
  entity: { eid },
  brief: { text: str(text) },
})

/** The session a lock names. */
let holderOf = (b: Bundle): string => str(comp(b, CLAIM).session)

// When an entry was written, as the kernel stamps it. A graph that stamps
// nothing has no timestamp to judge a stall by, which the check reports rather
// than passing silently.
let writtenAt = (b: Bundle): number => Date.parse(str(comp(b, 'created').at))

// The session a call speaks for: the one `--session` names, else whoever is
// asking — the actor the caller was authenticated as records which run the
// call came through.
let asking = async (call: Bundle, graph: Graph): Promise<string> => {
  let said = str(argsOf(call).session)
  let session = said
    ? (await sessionFor(graph, said, ['session.id']))?.entity.eid
    : str(who(call)?.via || who(call)?.by)
  if (!session) {
    throw new Refused(
      said
        ? `no session answers to ${said}`
        : 'nobody is asking — say --session',
    )
  }
  return session
}

/** The implementations behind the tools ./vocab.json declares. The calling
 * application's vocabulary is what the checks name an entity with, and its
 * options are what they judge a stall by. */
export let runs = (
  host: {
    vocab: Vocab
    stopping?: AbortSignal
    config?: { db?: string; port?: number; hostname?: string; person?: string }
    clock?: Pick<Clock, 'now'>
  },
  options: Options = {},
): Runs => ({
  session_cache: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let value = await (await cache()).cacheRead(graph, {
      from: typeof args.from == 'string' ? args.from : undefined,
      until: typeof args.until == 'string' ? args.until : undefined,
      session: typeof args.session == 'string' ? args.session : undefined,
      requests: args.requests == true,
    })
    return [valued(call, value)]
  },

  session_compaction: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let value = await (await compaction()).compactionRead(graph, {
      from: typeof args.from == 'string' ? args.from : undefined,
      until: typeof args.until == 'string' ? args.until : undefined,
      session: typeof args.session == 'string' ? args.session : undefined,
    })
    return [valued(call, value)]
  },

  session_drop: async (call, graph): Promise<Bundle[]> => {
    let session = str(argsOf(call).session)
    let { drop, archivedOf, repliedIn } = await dropping()
    let dropped = await drop(graph, session, await repliedIn(graph, session))
    return [valued(call, { dropped, ...await archivedOf(graph, session) })]
  },

  // The harness writes the call before it runs it, and the duty may not have
  // read it yet: the transcript is read to its end first.
  session_manage: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let session = str(args.session)
    let { caught } = await service()
    await measured('caught_ms', () => caught(graph, session))
    let given = args.args
    let { contextCall } = await managing()
    let body = await measured('context_call_ms', () =>
      contextCall(
        graph,
        session,
        str(args.call),
        str(args.tool),
        given && typeof given == 'object'
          ? given as Record<string, unknown>
          : {},
        (entries) => measure('transcript_entries', entries),
      ))
    return [{
      entity: { eid: '$said' },
      content: { body },
      output: { source: call.entity.eid },
    }]
  },

  session_send: async (call, graph): Promise<Bundle[]> =>
    await (await sending()).send(call, graph, {
      reach: options.reach,
      stopping: host.stopping,
    }),

  claim_take: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    return [{
      entity: { eid: str(args.target) },
      [CLAIM]: { session: await asking(call, graph) },
    }]
  },

  // Stays up until its process stops, or with `once` until it has said
  // something and a quiet window passed with nothing new, so the call is
  // `running` for as long as somebody is listening — the way `serve` is while
  // it answers.
  session_listen: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    // A command run in-process writes as its process, not as the transcript
    // that ran it, so "whoever is asking" may be no session at all — and a
    // listener for nobody is silent, which reads as nothing to hear.
    let session = await asking(call, graph)
    let [row] = await graph.get([session])
    if (!row?.[SESSION]) {
      throw new Refused(
        'no session is asking — say --session, for example ' +
          '--session "$CLAUDE_CODE_SESSION_ID"',
      )
    }
    await listen(graph, who(call), session, {
      // Not console.log, which says nothing when the reader is gone: the line
      // would be marked heard by nobody.
      out: (line) => {
        let left = new TextEncoder().encode(line + '\n')
        while (left.length) {
          left = left.subarray(systemProcess.stdout.writeSync(left))
        }
      },
      fault: (error) => fault(error, 'session listen', { session }),
      every: 1000 * (Number(args.every) || 2),
      once: args.once == true,
      quiet: args.quiet == null ? QUIET : 1000 * (Number(args.quiet) || 0),
      stop: host.stopping,
      holder: selfEid(),
      gone: (holder) => gone(store(graph), holder, { me: selfEid() }),
    })
    return []
  },

  claim_release: (call): Bundle[] => [{
    entity: { eid: str(argsOf(call).target) },
    [CLAIM]: null,
  }],

  session_alert: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let session = String(args.session)
    let rows = await spendAlerts(graph, session, who(call), args)
    if (rows.length) await graph.apply(rows)
    return [{
      entity: { eid: crypto.randomUUID() },
      content: { body: await spendSaid(graph, session) },
      output: { source: call.entity.eid },
    }]
  },

  session_brief: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let id = idIn(args)
    if (!id) return [briefed(await asking(call, graph), args.text)]
    let s = await sessionFor(graph, id, ['session.id'])
    // A transcript nobody has created yet is created here, carrying its own
    // name, the way `session_context` reifies one. Never on the word the
    // caller typed: `--session S-37703` is a human id, not an eid, and taking
    // it for one mints an entity whose eid is `S-37703` (./who.ts is what
    // tells the two apart).
    return [
      s ? briefed(s.entity.eid, args.text) : {
        ...briefed('$session', args.text),
        [SESSION]: { id },
      },
    ]
  },

  session_pause: async (call, graph): Promise<Bundle[]> => {
    let session = str(who(call)?.via)
    let [row] = session ? await graph.get([session], [SESSION]) : []
    if (!row?.[SESSION] || !waitsOnPlans(graph)) {
      throw new Refused(
        'a session must ask to pause itself on a graph with wakes',
      )
    }
    let { until, note } = argsOf(call)
    let at = Date.parse(str(until))
    if (!Number.isFinite(at) || at <= (host.clock ?? system).now()) {
      throw new Refused('the plan reset must be a future instant')
    }
    return [
      planWait(session, {
        at: new Date(at).toISOString(),
        note: str(note),
        resume: true,
      }),
    ]
  },

  // A hand-up is the caller's own knock: the door writes what this returns
  // through the session that asked, and that is what makes it one
  // (./routine.ts).
  session_handup: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let session = str(who(call)?.via)
    let knock = session
      ? await (await help()).handed(
        graph,
        session,
        str(args.about),
        str(args.text),
      )
      : undefined
    if (!knock) {
      throw new Refused(
        'a hand-up goes to the operator of the project a session works ' +
          'for, and this call came through no session that works for one',
      )
    }
    return [knock]
  },

  // The start of the loop: the transcript becomes an entity, and what it
  // holds comes back as the prose the harness injects. Its own id and its
  // locks, and deliberately nothing else — see the head of this file. The id
  // is the transcript's own line in the answer (./views.ts `tile`), drawn
  // from what the write landed, so a transcript created here reads as the
  // number it was just given; the locks are said beneath it.
  session_context: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let prompt = promptHook(args.hook)
    if (prompt) {
      let body = promptContext(prompt, tailTextSync)
      return body
        ? [{
          entity: { eid: '$said' },
          content: { body },
          output: { source: call.entity.eid },
        }]
        : []
    }
    let id = idIn(args)
    if (!id) return []
    // A subagent starting is a session of its own, spawned by the one the
    // hook names, and written now, before its first command: a command it
    // runs in its worktree speaks for it (@yaks/cli `via`), and a call it
    // makes through the MCP tools is heard as its own (./announce.ts).
    let agent = hooked(args.hook).agent
    if (agent) return (await spawning(graph, id, agent)).rows
    let found = await sessionFor(graph, id, [
      'session.id',
      'session.operator',
      'session.persona',
    ])
    let actor = str(args.actor)
    let eid = found?.entity.eid ?? '$session'
    // A session wears the persona whose agent file it was started with
    // (Claude Code's `--agent`, the hook's `agent_type`); one started without
    // and wearing none yet wears the one its checkout carries, which is the
    // one its instruction files say: that is the project it works for
    // (./listen.ts). Only a persona it does not already wear is written.
    let recorded = str(comp(found, SESSION).persona)
    let { wears, cwd } = hooked(args.hook)
    let chosen = graph.vocab.prop(SESSION, 'persona')
      ? wears && await (await personas()).agentPersona(graph, wears) ||
        !recorded &&
          (await (await personas()).carried(graph, cwd))?.persona.entity.eid
      : undefined
    let persona = chosen && chosen != recorded ? chosen : undefined
    // A fresh transcript holds nothing: it has no entity yet, so nothing in
    // the graph can name it as a holder.
    let held = minted(eid)
      ? await graph.read(query`.${CLAIM}.session=${eid}&*`)
      : []
    let operator = comp(found, SESSION).operator == true
    let [told, connected] = await Promise.all([
      asked(graph, persona || recorded, operator),
      operator && host.config?.person
        ? recentConnected(
          graph,
          host.config.person,
          (host.clock ?? system).now(),
        )
        : [],
    ])
    return [
      // Only the difference is written back — a transcript's own properties are
      // not this tool's to restate.
      {
        entity: { eid },
        [SESSION]: {
          // The id the caller typed names the transcript; it is written only
          // where the transcript has none. An MCP connection is found by its
          // own id (@yaks/mcp), which an eid typed here must not replace.
          ...(str(comp(found, SESSION).id) ? {} : { id }),
          ended: null,
          ...(actor ? { actor } : {}),
          ...(persona ? { persona } : {}),
        },
      },
      {
        entity: { eid: '$said' },
        content: {
          body: [
            ...section(
              host.vocab,
              'claimed',
              held,
              await asksUnder(graph, held),
            ),
            ...told.flatMap(([title, rows]) => [
              '',
              ...section(host.vocab, title, rows),
            ]),
            ...connected,
            ...operator ? [wakes(id)] : [],
          ].join('\n'),
        },
        output: { source: call.entity.eid },
      },
    ]
  },

  // The end of it: what the session did, and everything it was holding let go.
  session_wrap: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let id = idIn(args)
    let s = id
      ? await sessionFor(graph, id, ['session.id', 'process.pid'])
      : undefined
    if (!s) return []
    let eid = s.entity.eid
    let held = await graph.read(query`.${CLAIM}.session=${eid}`)
    // A managed run keeps the task it is parked on: a dependency finishing
    // runs it again, and its ending lets go of the rest (./wake.ts).
    let kept = new Set<string>()
    let { waits } = s.process && held.length ? await wake() : {}
    for (let b of waits ? held : []) {
      if (await waits!(graph, eid, b.entity.eid)) kept.add(b.entity.eid)
    }
    return [
      { entity: { eid }, [SESSION]: { ended: true } },
      ...(args.brief == null ? [] : [briefed(eid, args.brief)]),
      ...held.filter((b) => !kept.has(b.entity.eid)).map((b): Bundle => ({
        entity: { eid: b.entity.eid },
        [CLAIM]: null,
      })),
    ]
  },

  session_open: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let { openInClaude } = await resume()
    let home = systemProcess.env.get('HOME') ?? '~'
    let account = (str(args.account) ||
      (await import('@yaks/model')).accountHome(
        'claude',
        (name) => systemProcess.env.get(name),
      ) || `${home}/.claude`).replace(/^~(?=\/|$)/, home)
    let session = str(args.session)
    let opened = await openInClaude(graph, session, {
      account,
      cwd: str(args.cwd) || undefined,
    })
    return [{
      entity: { eid: '$said' },
      content: {
        body: [
          opened.written
            ? `wrote ${opened.written} lines of it into ${opened.path}`
            : `${opened.path} holds all of it already`,
          `resume it in Claude Code with /resume ${session}, or from a ` +
          `shell: cd ${opened.cwd} && claude --resume ${session}`,
        ].join('\n'),
      },
      output: { source: call.entity.eid },
    }]
  },

  hooks_install: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let { install, settingsPath, installed, connect, configPath } =
      await hooks()
    // The `yak serve` of this graph's config, where it would listen.
    let server = str(args.server) ||
      (await import('@yaks/api/address')).served(host.config ?? {})
    let remove = !!args.remove
    let yak = str(args.yak) || undefined
    // Into the account named, else into every Claude Code account the graph
    // knows, or this process's own where it knows none.
    let claude = identityEid('provider', ['claude'])
    let known = (await graph.read('.account *'))
      .map((b) => b.account as { home?: string; provider?: string })
      .filter((a) => a.provider == claude && a.home).map((a) => a.home!)
    let home = systemProcess.env.get('HOME') ?? '~'
    let accounts = args.account
      ? [str(args.account).replace(/^~(?=\/|$)/, home)]
      : args.path || args.config || !known.length
      ? [undefined]
      : known
    let said = accounts.map((account) => {
      let done = install(str(args.path) || settingsPath(account), {
        server,
        yak,
        remove,
      })
      // The plugin carries the MCP connection where the account runs it.
      let config = str(args.config) || configPath(account)
      let name = connect(config, {
        server,
        yak,
        name: str(args.name) || undefined,
        remove: remove || done.plugin,
      })
      return installed(done, server, remove, { path: config, name })
    })
    return [{
      entity: { eid: '$said' },
      content: { body: said.join('\n\n') },
      output: { source: call.entity.eid },
    }]
  },

  claim_check: async (call, graph) => {
    let id = human(host.vocab)
    // Whole, since a lock is shown by the id its entity's kind gives it.
    let locks = await graph.read(and(present(`${CLAIM}.session`), every()))
    let holders = [...new Set(locks.map(holderOf))]
    let rows = holders.length ? await graph.get(holders) : []
    // A tombstoned holder is a holder that is gone: `claim.session` is declared
    // `death: 'release'`, so a lock still naming one is the same leak.
    let held = new Map(
      rows.filter((b) => b[TOMBSTONE] == null && b[SESSION] != null)
        .map((b) => [b.entity.eid, b]),
    )
    let over = new Map<string, string>()
    for (let eid of held.keys()) {
      let mark = marksOf(held.get(eid)).ended
      let state = await entryStatus(graph, eid)
      if (ENDED.includes(state)) over.set(eid, state)
      else if (mark) over.set(eid, 'ended')
    }
    let found = locks.flatMap((b): Finding[] => {
      let eid = holderOf(b)
      let holder = held.get(eid)
      if (!holder) {
        return [{
          level: 'warn',
          text: `${id(b)} is locked by ${eid}, which this graph has no ` +
            `session for — start-up frees these, so this one went since`,
        }]
      }
      let state = over.get(eid)
      return state
        ? [{
          level: 'warn',
          text: `${id(b)} is locked by ${id(holder)}, whose transcript ` +
            `${state} — nothing will resume it, and nobody else may write`,
        }]
        : []
    })
    return checked(
      call.entity.eid,
      'no entity is locked by a session that is over',
      found,
    )
  },

  session_check: async (call, graph) => {
    let id = human(host.vocab)
    let hours = options.hours ?? HOURS
    let cutoff = Date.now() - hours * 3_600_000
    // The transcripts owing something, by their status (./status.ts, the
    // rule everything reads), and the newest line of each alone: when it was
    // written.
    let owing = await graph.read(query`.${SESSION}.status=${OWING}&*`)
    let newest = await Promise.all(
      owing.map((s) => newestOf(graph, s.entity.eid)),
    )
    if (owing.length && newest.every((b) => !b || isNaN(writtenAt(b)))) {
      return checked(call.entity.eid, 'no transcript has stalled', [{
        level: 'warn',
        text: 'this graph stamps no time on an entry, so a transcript that ' +
          'stalled cannot be told from one that is merely quiet — UNVERIFIED',
      }])
    }
    let found = owing.flatMap((s, i): Finding[] => {
      let state = str(comp(s, SESSION).status)
      let at = newest[i] ? writtenAt(newest[i]) : NaN
      if (isNaN(at) || at > cutoff) return []
      return [{
        level: 'warn',
        text: `${id(s)} has been ${state} since ${
          new Date(at).toISOString()
        } — over ${hours}h owed ${
          state == 'pending' ? 'a turn' : 'an answer'
        }, with nothing appended since`,
      }]
    })
    return checked(call.entity.eid, 'no transcript has stalled', found)
  },
})
