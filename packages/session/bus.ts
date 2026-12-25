// Delivery of the session bus. Words given a session from outside it, a
// person's by a page, a channel or a conversation tool, are taken in once
// each (./intake.ts); what is addressed to a session in the graph is
// delivered to it as below. A native transcript gets an input in the same
// batch that marks the item said; a caller using a tool sees owed lines in
// that tool's reply, or, when its harness reports to the hook door, the
// context that harness adds after a call of its own (./routes.ts). The
// listener for an outside harness uses listen.ts.
//
// A native transcript answers its inputs with a model turn that reads its
// whole context, so all that is waiting for one is written in one batch and
// taken in one turn: an item waits through a quiet window for more
// ({@link ripe}), as it does for `yak session listen --once`.
//
// The native side follows the graph's commits ({@link follow}): its own
// graph's, and through the host's feed every other process's. A pass looks at
// what was written since the last one, so its cost follows what can be said,
// not the unsaid history (thousands of agents' comments and letters nobody
// hears), and a quiet graph reads nothing. A written item is asked about
// alone. A transcript entry asks again about its own session, which may have
// come to work and so hear what is held for its project. Any other way an
// item reaches a session (a claim, a session's persona, where a record is
// filed) changes rarely, and the pass after it asks about everything, as the
// first pass does.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import type { Feed } from '@yaks/host'
import { after, type Clock, groupBy, resolvers, sleep, system } from '@yaks/fp'
import { derivedEid } from '@yaks/graph/identity'
import { who } from '@yaks/graph/call'
import {
  absent,
  and,
  type Clause,
  eq,
  fields,
  list,
  or,
  present,
} from '@yaks/query'
import { CLAIM, SESSION } from './comp.ts'
import { MAIL_RECIPIENT, MAIL_SESSION } from './mail-route.ts'
import {
  arrived,
  comments,
  creatorOf,
  deliver,
  deliverAll,
  ends,
  heirs,
  HOLD,
  knocked,
  natives,
  type News,
  type Owed,
  pending,
  type Projects,
  projects,
  QUIET,
  replies as replyRoutes,
  type Routes,
  undeliver,
} from './listen.ts'
import { type Beside, recall, type Recalling } from './recall.ts'
import { PLAN_WAIT, waitingOnPlan, waitsOnPlans } from './plan-wait.ts'
import { sessionFor } from './who.ts'

let comp = (b: Bundle, name: string): Comp => (b[name] ?? {}) as Comp

/** What a pass looks at: every unsaid item, or the items written and the
 * sessions whose transcripts moved since the last pass. */
export type Scope = { all: boolean; items: Set<Eid>; sessions: Set<Eid> }

/** A scope with nothing in it, or with everything. */
export let scope = (all = false): Scope => ({
  all,
  items: new Set(),
  sessions: new Set(),
})

let idle = (s: Scope) => !s.all && !s.items.size && !s.sessions.size

// The components an item is, and those that route one to a session.
let ITEMS = ['comment', 'knock', 'deliver', 'mail', 'notified', MAIL_SESSION]
let ROUTES = [
  CLAIM,
  SESSION,
  'process',
  'persona',
  'filed',
  'project',
  'using',
  'email',
]

let item = (b: Bundle) => ITEMS.some((c) => c in b)

/** Add to `into` what these committed bundles give a pass to look at. */
export let noted = (into: Scope, bundles: Bundle[]): Scope => {
  for (let b of bundles) {
    // Removing a wait can make old items owed without writing them again.
    if (PLAN_WAIT in b || 'tombstone' in b || ROUTES.some((c) => c in b)) {
      into.all = true
    } else if (item(b)) into.items.add(b.entity.eid)
    let session = comp(b, 'entry').session
    if (typeof session == 'string') into.sessions.add(session)
  }
  return into
}

/** Hand `hear` every commit: this graph's own through its `effect` phase,
 * and every other process's through the host's feed. Without a feed the
 * others' commits cannot be heard, so nothing is heard, and the caller asks
 * about everything instead. Returns what unsubscribes the feed. */
let heed = (
  host: { graph: Graph; feed?: Feed },
  name: string,
  hear: (bundles: Bundle[], missed: boolean) => void,
): (() => void) | undefined => {
  let stop = host.feed?.((news) => hear(news.applied.flat(), news.missed))
  if (stop) {
    host.graph.use({
      name,
      hooks: { effect: (bundles) => (hear(bundles, false), bundles) },
    })
  }
  return stop
}

let merge = (into: Scope, from: Scope): Scope => {
  into.all ||= from.all
  for (let id of from.items) into.items.add(id)
  for (let id of from.sessions) into.sessions.add(id)
  return into
}

let among = (ids?: Eid[]): Clause[] =>
  ids ? [eq('entity.eid', ids.length == 1 ? ids[0] : list(...ids))] : []

// Find pending items first. Most sessions have no bus work, so a timer never
// needs to scan their transcripts. `ids` keeps to those items.
let candidates = async (
  g: Graph,
  news: News,
  ids?: Eid[],
): Promise<Eid[]> => {
  let route = (...props: string[]) =>
    fields(...props.filter((p) => {
      let [c, key] = p.split('.')
      return g.vocab.prop(c, key)
    }))
  let unsaid = (component: string, ...clauses: Clause[]) =>
    and(present(component), ...among(ids), ...clauses, absent('notified'))
  let queries = [
    ...g.vocab.comp('knock')
      ? [
        unsaid(
          'knock',
          present('knock.target.session'),
        ),
        unsaid('knock', present('knock.target.claim.session')),
      ]
      : [],
    ...g.vocab.comp('deliver')
      ? [unsaid(
        'deliver',
        present('deliver.to.session'),
      )]
      : [],
    ...g.vocab.comp('mail') && g.vocab.comp(MAIL_SESSION)
      ? [unsaid('mail', present(MAIL_RECIPIENT))]
      : [],
  ]
  // A reply is for the session that wrote the letter or record it answers, and once
  // that session is over, for a session of the project it reached; any other
  // letter that reached a project, and a knock at one, is that project's from
  // the start.
  let reached = g.vocab.comp('mail')
    ? await g.read(
      and(
        ...among(ids),
        ...arrived(g.vocab).clauses,
        route('mail.target', 'mail.reply_to'),
      ),
    )
    : []
  let projects = g.vocab.comp('knock') && g.vocab.comp('project')
    ? await g.read(
      and(...among(ids), ...knocked().clauses, route('knock.target')),
    )
    : []
  // First select unsaid human comments, then inspect only their targets.
  // Following target.created.via.session inside the global comment scan made
  // SQLite repeat the target chain over every historical comment each tick.
  let creators = [
    ...new Set([
      ...news.comments.creators.values(),
      ...news.replies.creators.values(),
    ]),
  ].filter(Boolean)
  let sessions = new Set(
    creators.length
      ? (await g.read(and(
        eq('entity.eid', list(...creators)),
        present('session'),
        fields('entity.eid'),
      ))).map((b) => b.entity.eid)
      : [],
  )
  let replies = news.replies.items.filter((b) =>
    sessions.has(
      news.replies.creators.get(String(comp(b, 'mail').reply_to)) ?? '',
    )
  )
  let items = [
    ...news.comments.items.filter((b) => {
      let on = String(comp(b, 'comment').target)
      return sessions.has(creatorOf(news.comments, b, on)) ||
        !!news.comments.holders.get(on)
    }),
    ...queries.length
      ? await g.read(and(
        or(...queries),
        route('knock.target', 'deliver.to', MAIL_RECIPIENT),
      ))
      : [],
  ]
  // A comment a session at work takes up is never held for a project.
  let comments = g.vocab.prop('filed', 'project')
    ? items.filter((b) => b.comment && !news.comments.taken.has(b.entity.eid))
    : []
  let targets = [
    ...new Set(
      [
        ...items.map((b) =>
          comp(b, MAIL_SESSION).session ??
            comp(b, 'comment').target ?? comp(b, 'knock').target ??
            comp(b, 'deliver').to
        ),
        ...replies.map((b) =>
          news.replies.creators.get(String(comp(b, 'mail').reply_to))
        ),
      ].filter((id): id is Eid => typeof id == 'string'),
    ),
  ]
  // A target is a session itself, or names the session that created or
  // claimed it; only those two references are read, never the whole record.
  let rows = targets.length
    ? await g.read(and(
      eq('entity.eid', list(...targets)),
      fields('created.via', `${CLAIM}.session`),
    ))
    : []
  return [
    ...new Set([
      ...targets,
      ...rows.flatMap((b) =>
        [comp(b, 'created').via, comp(b, CLAIM).session].filter((
          id,
        ): id is Eid => typeof id == 'string')
      ),
      ...await heirs(g, [...replies, ...reached, ...projects, ...comments]),
    ]),
  ]
}

// The native transcripts among these entities which can hear, each with
// whether its last turn failed. A failed one is over for what reaches it
// through what it wrote or holds, which its project hears instead
// (./listen.ts `held`), but what is said to it by name, a knock at it or a
// letter delivered to it, opens its next turn, as it reopens one that ended
// (./reopen.ts). An outside session's long log is never loaded to tell.
let hearing = async (
  g: Graph,
  ids: Eid[],
): Promise<Map<Eid, boolean>> => {
  let found = ids.length
    ? await natives(g, [eq('entity.eid', list(...ids))], [`${SESSION}.ended`])
    : []
  let gone = await ends(g, found)
  return new Map(
    found.map((s) => s.entity.eid)
      .filter((id) => (gone.get(id) ?? 'failed') == 'failed')
      .map((id) => [id, gone.has(id)]),
  )
}

// What a failed transcript hears of the news: only what is said to it by
// name, which {@link pending} reads for itself.
let byName = (news: News): News => {
  let none = { items: [], creators: new Map(), holders: new Map() }
  return {
    ...news,
    comments: { ...none, taken: news.comments.taken },
    replies: { ...none, taken: news.replies.taken },
  }
}

/** A line a native transcript is owed: the item, what is said of it, and the
 * session it is said to. */
export type Due = { session: Eid } & Owed

/** What one pass over native sessions owes them, read and not yet said: the
 * lines {@link feed} appends. A scope keeps the pass to the items it names and
 * the sessions it names, each asked about all it is owed. */
export let due = async (g: Graph, at: Scope = scope(true)): Promise<Due[]> => {
  if (!g.vocab.comp('notified')) return []
  let out: Due[] = []
  let ids = at.all ? undefined : [...at.items]
  let news: News = {
    comments: await comments(g, ids),
    replies: await replyRoutes(g, ids),
  }
  let found = !ids || ids.length ? await candidates(g, news, ids) : []
  let listening = await hearing(g, [...new Set([...found, ...at.sessions])])
  if (listening.size) news.projects = await projects(g)
  for (let [id, failed] of listening) {
    for (let said of await pending(g, id, failed ? byName(news) : news)) {
      out.push({ session: id, ...said })
    }
  }
  return out
}

/** The input entry that says an item to a native session: one entry per
 * session and item, so saying it again writes nothing new. Its empty `source`
 * says the body holds the words alone, so a host's channel framing is read
 * before them. */
export let input = (session: Eid, item: Eid, body: string): Bundle => ({
  entity: { eid: derivedEid(`session bus ${session} ${item}`) },
  entry: { session },
  intake: { item, source: '' },
  content: { body },
})

// When a line's item was written; one that says no time was never not there.
let writtenAt = (d: Due): number => {
  let at = Date.parse(String(comp(d.item, 'created').at))
  return isNaN(at) ? -Infinity : at
}

/** The lines ready to be said at `now`, and those `held` for more with when
 * the first of them is ready (`at`). A session's lines are said together,
 * once nothing new was written for it in `quiet` ms, and no later than
 * {@link HOLD} such windows after the oldest of them. An item that says no
 * time is not waited on. */
export let ripe = (
  due: Due[],
  now: number,
  quiet: number,
): { ready: Due[]; held: Due[]; at: number } => {
  let ready: Due[] = [], held: Due[] = [], at = Infinity
  for (let lines of groupBy(due, (d) => d.session).values()) {
    let times = lines.map(writtenAt)
    let when = Math.min(
      Math.max(...times) + quiet,
      Math.min(...times) + quiet * HOLD,
    )
    if (when <= now) ready.push(...lines)
    else {
      held.push(...lines)
      at = Math.min(at, when)
    }
  }
  return { ready, held, at }
}

/** Append these lines as inputs, each session's in one committed batch and
 * in the order their items were written, so the session wakes once and one
 * turn takes them all. A line a session's own worker wrote names that worker
 * (`attention{worker}`): its report, which a session that drops leaves out
 * once it has replied (./pruning.ts). A batch that fails leaves its items unmarked, so the
 * next pass can retry them, and an item another session was given first is
 * left out of it and not said twice. `attention` wakes the effects role's
 * runner. Answers how many were said. */
export let give = async (g: Graph, due: Due[]): Promise<number> => {
  let count = 0
  for (let [session, lines] of groupBy(due, (d) => d.session)) {
    let said = lines
      .toSorted((a, b) => (writtenAt(a) - writtenAt(b)) || 0)
      .map(({ item, line, same, starter }) => ({
        item,
        same,
        together: [{
          ...input(session, item.entity.eid, line),
          attention: starter == session
            ? { worker: comp(item, 'created').via }
            : {},
        }, {
          entity: { eid: session },
          $was: { session: { ended: null } },
        }],
      }))
    count += (await deliverAll(
      g,
      null,
      said,
      waitsOnPlans(g)
        ? (tx) =>
          after(tx.read(waitingOnPlan([session])), (plans) => !plans.length)
        : undefined,
    )).length
  }
  return count
}

/** One pass over native sessions: each line {@link due} is given as an
 * input ({@link give}), with what `beside` sets under it (./recall.ts). */
export let feed = async (
  g: Graph,
  at?: Scope,
  beside: Beside = (owed) => Promise.resolve(owed),
): Promise<number> => give(g, await beside(await due(g, at)))

/** Feed native sessions until `signal` aborts: a first pass over everything,
 * then a pass each time a commit gives one something to look at, at once. A
 * session's lines wait for more through a `quiet` window ({@link ripe}), and
 * the pass that says them comes when it closes. A host with no feed cannot
 * hear other processes' commits, so it asks about everything every `every`
 * ms. A pass that fails is reported and its scope asked about again after
 * `every` ms; `clock` is the time it keeps, and `wait` what waits on it. */
export let follow = async (
  host: Recalling & { feed?: Feed },
  signal: AbortSignal,
  options: {
    every?: number
    quiet?: number
    clock?: Clock
    wait?: (ms: number, signal: AbortSignal) => Promise<unknown>
  } = {},
): Promise<void> => {
  let { every = 1000, quiet = QUIET, clock = system } = options
  let wait = options.wait ?? ((ms, signal) => sleep(ms, signal, clock))
  let { beside } = recall(host)
  // What a commit gave the next pass to look at, and the lines the last one
  // held, with when the first of them is ready.
  let next = scope(true), held = scope(), opens = Infinity
  let bell = resolvers<void>()
  let ring = () => bell.resolve()
  signal.addEventListener('abort', ring, { once: true })
  let stop = signal.aborted
    ? undefined
    : heed(host, '@yaks/session/bus', (bundles, missed) => {
      if (signal.aborted) return
      noted(next, bundles).all ||= missed
      if (!idle(next)) ring()
    })
  // Until a commit rings, or the window on what is held closes.
  let rest = async () => {
    if (opens == Infinity) return await bell.promise
    let woken = new AbortController()
    await Promise.race([
      bell.promise,
      wait(opens - clock.now(), AbortSignal.any([signal, woken.signal])),
    ])
    woken.abort()
  }
  try {
    while (true) {
      let now = stop ? merge(next, held) : scope(true)
      next = scope(), held = scope(), opens = Infinity
      try {
        if (!idle(now)) {
          let found = ripe(await due(host.graph, now), clock.now(), quiet)
          await give(host.graph, await beside(found.ready))
          for (let { session, item } of found.held) {
            held.sessions.add(session)
            held.items.add(item.entity.eid)
          }
          opens = found.at
        }
      } catch (error) {
        await (host.report?.(error) ?? console.error('session bus —', error))
        merge(next, now)
        await wait(every, signal)
      }
      if (signal.aborted) return
      if (!stop) await wait(every, signal)
      else if (idle(next)) await rest()
      bell = resolvers()
    }
  } finally {
    stop?.()
    signal.removeEventListener('abort', ring)
  }
}

/** A process's book of the unsaid person-written comments and replies, by
 * the creator of what each answers, and of the graph's projects: what
 * {@link pending} reads for one outside session at its doors instead of every
 * unsaid item in the graph and the walk to its projects. */
export type Ledger = {
  /** The comments and replies owed to this session, read again by id. */
  owed: (session: Eid) => Promise<News>
}

/** What a door over this host's graph needs to hear for one session, and to
 * set beside its person's words what they said before (./recall.ts). */
export type Door = Recalling & {
  feed?: Feed
  stopping?: AbortSignal
}

let ledgers = new WeakMap<Graph, Ledger>()

// How many written items a ledger keeps to read again before it reads
// everything instead: a door unused for long costs one full read, not memory
// that grows with every commit meanwhile.
let BACKLOG = 5000

/** The graph's ledger, kept from its commits, as {@link follow} keeps the
 * native bus: the first use reads every unsaid comment and reply once, and
 * each later use reads again only the items written since, so a door's read
 * costs what its session is owed and what was written meanwhile. What routes
 * an item here, the creator of what it answers, is written before it and
 * never changes. A said item is dropped when its mark is heard. The projects
 * are read again only after a commit writes a project. Undefined for a host
 * with no feed, whose doors read everything each time; a missed commit reads
 * everything again. */
export let ledger = (host: Door): Ledger | undefined => {
  let kept = ledgers.get(host.graph)
  if (kept || !host.feed) return kept
  let g = host.graph
  let by = new Map<Eid, Set<Eid>>(), whose = new Map<Eid, Eid>()
  let written = new Set<Eid>(), stale = true
  // The projects as last read, and how many commits have written one: a read
  // that a write overtook is used once and not kept.
  let tree: Projects | undefined, moved = 0
  let stop = heed(host, '@yaks/session/ledger', (bundles, missed) => {
    stale ||= missed
    let filed = missed
    for (let b of bundles) {
      if (item(b)) written.add(b.entity.eid)
      filed ||= 'project' in b || !!tree?.has(b.entity.eid)
    }
    if (filed) tree = undefined, moved++
    if (written.size > BACKLOG) stale = true
    if (stale) written.clear()
  })
  let known = async () => {
    if (tree) return tree
    let at = moved, read = await projects(g)
    if (at == moved) tree = read
    return read
  }
  host.stopping?.addEventListener('abort', () => stop?.(), { once: true })
  let enter = (r: Routes, name: string, prop: string) => {
    for (let b of r.items) {
      let creator = creatorOf(r, b, String(comp(b, name)[prop]))
      if (!creator) continue
      by.set(creator, (by.get(creator) ?? new Set()).add(b.entity.eid))
      whose.set(b.entity.eid, creator)
    }
  }
  let drop = (id: Eid) => {
    by.get(whose.get(id) ?? '')?.delete(id)
    whose.delete(id)
  }
  let read = async (ids?: Eid[]) => {
    let news = {
      comments: await comments(g, ids),
      replies: await replyRoutes(g, ids),
    }
    enter(news.comments, 'comment', 'target')
    enter(news.replies, 'mail', 'reply_to')
    return news
  }
  let update = async () => {
    let ids = stale ? undefined : [...written]
    if (ids && !ids.length) return
    stale = false
    written.clear()
    if (ids) ids.forEach(drop)
    else {
      by.clear()
      whose.clear()
    }
    try {
      await read(ids)
    } catch (error) {
      stale = true
      throw error
    }
  }
  // One use at a time, so two doors at once never index a read twice.
  let turn: Promise<unknown> = Promise.resolve()
  let made: Ledger = {
    owed: (session) => {
      let done = turn.then(async () => {
        await update()
        let ids = [...by.get(session) ?? []]
        ids.forEach(drop)
        let news = await read(ids)
        return { ...news, projects: await known() }
      })
      turn = done.catch(() => {})
      return done
    },
  }
  ledgers.set(g, made)
  return made
}

// Every line owed to an outside session, each marked said as it is taken,
// and under a line the host's person wrote, what they said before.
// The mark names the session it was said to as what carried it, as
// `yak session listen` does, not the process whose door said it.
let owed = async (host: Door, id: Eid): Promise<Owed[]> => {
  let g = host.graph
  let out: Owed[] = []
  for (let said of await pending(g, id, await ledger(host)?.owed(id))) {
    if (await deliver(g, { via: id }, said.item, [], said.same)) {
      out.push(said)
    }
  }
  return recall(host).beside(out)
}

// Whether a session's harness reports to the hook door. Both doors below run
// on every tool call, so they read `hooked` and the session's id, never the
// session whole: that derives its status and cost from its log, tens of
// milliseconds of the web's one thread for a long transcript.
let hooked = async (g: Graph, id: Eid): Promise<boolean> =>
  !!(await g.get([id], ['hooked']))[0]?.hooked

/** Lines owed to an outside caller, appended to a direct tool reply. A
 * session whose harness reports to the hook door ({@link heard}) hears there
 * instead: its forks and subagents call tools under its id too, and the first
 * of them to call would take what its own line of work is owed. */
export let reply = async (host: Door, call: Bundle): Promise<Bundle[]> => {
  let g = host.graph
  if (!g.vocab.comp('notified')) return []
  let id = who(call)?.via
  if (!id) return []
  let [session] = await g.read(
    and(eq('entity.eid', id), fields(`${SESSION}.id`)),
  )
  if (
    !session?.session || await hooked(g, id) ||
    (await hearing(g, [id])).size
  ) return []
  return (await owed(host, id)).map(({ item, line }) => ({
    entity: {
      eid: derivedEid(`session reply ${call.entity.eid} ${item.entity.eid}`),
    },
    content: { body: line },
  }))
}

/** What a harness hook reports: the harness's id for its session, and the
 * subagent the event came from, when it came from one (Claude Code's
 * `session_id` and `agent_id`). */
export type Hook = {
  session_id?: unknown
  agent_id?: unknown
  hook_event_name?: unknown
}

/**
 * The hook door's answer to one event: the lines owed to the session, when
 * the event came from the session's own line of work, as the context the
 * harness adds to it, or at the end of a turn (`Stop`) as the reason the stop
 * is blocked, so the agent takes them up before its run ends. An event from a subagent hears nothing, so what the
 * session is owed waits for the session. The first event, a subagent's too,
 * marks the session `hooked`, and from then on the bus says nothing in a tool
 * reply to it, which cannot tell the session from its subagents.
 *
 * The lines are marked said as they are taken, and `reaches` then asks the
 * door whether its answer can still reach the harness. A harness that gave up
 * on the hook while the lines were read and marked gets none of them, and
 * they stay owed for its next hook or `yak session listen`: a line said twice
 * beats a line lost.
 */
export let heard = async (
  host: Door,
  hook: Hook,
  reaches: () => Promise<boolean> = () => Promise.resolve(true),
): Promise<object> => {
  let g = host.graph
  if (!g.vocab.comp('notified')) return {}
  let said = typeof hook.session_id == 'string' ? hook.session_id : ''
  let session = said ? await sessionFor(g, said, [`${SESSION}.id`]) : undefined
  if (!session?.session) return {}
  let id = session.entity.eid
  if (!await hooked(g, id)) await g.apply([{ entity: { eid: id }, hooked: {} }])
  if (hook.agent_id) return {}
  let taken = await owed(host, id)
  if (!taken.length) return {}
  if (!await reaches()) {
    await undeliver(
      g,
      null,
      taken.flatMap(({ item, same }) => [item, ...same]),
    )
    return {}
  }
  let text = taken.map(({ line }) => line).join('\n')
  let event = String(hook.hook_event_name ?? 'PostToolUse')
  // A turn's end takes no added context: what is owed blocks the stop, and
  // the harness hands its reason to the agent as the next turn.
  return event == 'Stop'
    ? { decision: 'block', reason: text }
    : { hookSpecificOutput: { hookEventName: event, additionalContext: text } }
}
