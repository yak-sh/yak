/**
 * One person's log: the stream their MCP clients hold open to hear from the
 * server between calls, and what is kept for a client that holds none.
 *
 * Streamable HTTP gives a client two channels: the `POST` that carries a call
 * and its reply, and a `GET` it holds open as Server-Sent Events. Every
 * notification sent down the `GET` takes an increasing event id and is kept in
 * storage, so a client that lost its connection reconnects with
 * `Last-Event-ID` and is sent what it missed. A client holding no stream, or
 * ignoring it, hears the same news as a line on its next tool result
 * ({@link Log.roster}, `Options.roster`).
 *
 * The host lends storage and a clock and keeps one {@link log} per person in
 * the one place every request for them reaches: a process, or a Durable
 * Object. {@link Log.serve} is its door and {@link remote} calls that door from
 * anywhere else. The host settles who is asking before either: a session id
 * only picks a stream within the person it already belongs to.
 *
 * This module imports neither the server nor the protocol, so an object that
 * only passes news along loads neither.
 *
 * @module
 */
import { IDEMPOTENCY } from '@yaks/api/headers'
import { type Clock, locks, system } from '@yaks/fp'
import { rosterLine } from './roster.ts'

/** The storage a log is kept in, by key. */
export type Keys = {
  get<T>(key: string): Promise<T | undefined>
  put(key: string, value: unknown): Promise<unknown>
}

/** One JSON-RPC notification. `reply` is a line the person's next tool result
 * carries too, for a client that never hears the stream. */
export type News = { method: string; params?: unknown; reply?: string }

/** The tool list a session holds: its version, and the names in it. */
export type Roster = { version: string; names: string[] }

/** What one call asks of its session: the roster the server lists now, and
 * the agent calling ('' or absent for one that named none). `init` records the
 * list a client just cached, as it connected or listed its tools again, and
 * compares nothing. `how` says how that agent calls a tool its client has not
 * listed: it goes with the news of one ({@link rosterLine}) and with a reply,
 * which may name one. */
export type Asked = Roster & {
  session: string
  init?: boolean
  agent?: string
  how?: string
  /** who is calling, as the person knows them */
  talk?: Talking
}

/** One conversation of an agent: the assistant's name, and an opaque
 * reference to the conversation. */
export type Talking = { agent: string; conversation: string }

/** What holding a line found: how many of the agent's conversations called
 * lately and are each owed it, and the names of the agents that did. */
export type Queued = { live: number; names: string[] }

/** The line one result would carry, and the notices and replies in it, which
 * the result that carried them hands back ({@link Log.said}). */
export type Heard = {
  line?: string
  notices?: string[]
  replies?: string[]
  /** the tools moved since this client listed them */
  moved?: boolean
}

/** What a result carried. */
export type Said = Asked & { notices?: string[]; replies?: string[] }

/** A line held for one agent's next tool result. A `live` one names the agent
 * as the person knows it ({@link Talking}) and is owed to each conversation of
 * it that called lately (`to`), each paying for itself; until one of them has
 * it (`got`), another conversation of the agent may take it too. With none
 * live, the next conversation to call takes it. */
export type Reply = {
  agent: string
  id: string
  line: string
  live?: boolean
  to?: string[]
  got?: boolean
}

/** The kept notifications, and the idempotency keys they were sent under. */
export type Kept = {
  seq: number
  lines: { id: number; frame: string }[]
  receipts?: { key: string; id: number }[]
}

// How many notifications a reconnect can be sent, how many receipts and
// sessions are remembered, and how many replies one agent may be owed.
let DEEP = 8
let RECEIPTS = 128
let SESSIONS = 64
let OWED = 20
// How lately a conversation called to be live, and how often a call is noted.
let LIVE = 24 * 60 * 60 * 1000
let NOTED = 60 * 60 * 1000

let sameName = (a: string, b?: string) => a.toLowerCase() == b?.toLowerCase()

// How long a stream may sit quiet before a comment keeps it from being
// dropped as idle.
let BEAT = 30_000

// The lists a release may move.
let LISTS = ['tools', 'resources', 'prompts']

let frame = ({ method, params }: News, id?: number) =>
  (id == null ? '' : `id: ${id}\n`) +
  `data: ${
    JSON.stringify({ jsonrpc: '2.0', method, ...(params ? { params } : {}) })
  }\n\n`

/**
 * The log with one more notification, and its id. A key already sent under
 * answers the id it had and appends nothing, so a retried send is one line.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { append } from '@yaks/mcp/stream'
 *
 * let { id, next } = append({ seq: 4, lines: [] }, { method: 'ping' }, 'k')
 * equal([id, next!.lines[0].frame.split('\n')[0]], [5, 'id: 5'])
 * equal(append(next!, { method: 'ping' }, 'k'), { id: 5 })
 * ```
 */
export let append = (
  kept: Kept,
  news: News,
  key?: string,
): { id: number; next?: Kept } => {
  let seen = key && kept.receipts?.find((r) => r.key == key)
  if (seen) return { id: seen.id }
  let id = kept.seq + 1
  return {
    id,
    next: {
      seq: id,
      lines: [...kept.lines, { id, frame: frame(news, id) }].slice(-DEEP),
      receipts: key
        ? [...kept.receipts ?? [], { key, id }].slice(-RECEIPTS)
        : kept.receipts,
    },
  }
}

/**
 * What to say to a session holding `was` when the server lists `now`: which
 * tool names moved, or nothing.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { stale } from '@yaks/mcp/stream'
 *
 * let was = { version: 'a', names: ['about'] }
 * equal(stale(was, { ...was, version: 'b' }), undefined)
 * equal(stale(was, { version: 'b', names: ['about', 'search'] })?.includes('new: search'), true)
 * ```
 */
export let stale = (
  was: Roster,
  now: Roster,
  how?: string,
): string | undefined =>
  was.version == now.version ? undefined : rosterLine(was.names, now.names, how)

/**
 * The replies held with `r` owed too: once, however often it is sent, and the
 * newest twenty of one agent's.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { owing } from '@yaks/mcp/stream'
 *
 * let r = { agent: 'claude-ai', id: 'm1', line: 'answered' }
 * equal(owing(owing([], r), r), [r])
 * ```
 */
export let owing = (held: Reply[], r: Reply): Reply[] => {
  let mine = held.filter((h) => h.agent == r.agent)
  if (mine.some((h) => h.id == r.id)) return held
  let dropped = new Set(mine.slice(0, Math.max(0, mine.length + 1 - OWED)))
  return [...held.filter((h) => !dropped.has(h)), r]
}

/**
 * What a call is owed: its agent's lines, and the live ones for its
 * conversation.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { owed, paid } from '@yaks/mcp/stream'
 *
 * let r = { agent: 'Claude', id: 'm1', line: 'blue', live: true, to: ['a', 'b'] }
 * let a = { agent: 'Claude', conversation: 'a' }
 * let left = paid([r], '', ['m1'], a)
 * equal(owed(left, '', a), [])
 * equal(owed(left, '', { ...a, conversation: 'b' }).length, 1)
 * ```
 */
export let owed = (held: Reply[], agent: string, talk?: Talking): Reply[] =>
  held.filter((h) =>
    h.live
      ? !!talk && sameName(h.agent, talk.agent) &&
        (!h.got || !!h.to?.includes(talk.conversation))
      : h.agent == agent
  )

/** The replies held, less what a result carried to this call. */
export let paid = (
  held: Reply[],
  agent: string,
  ids: string[],
  talk?: Talking,
): Reply[] =>
  held.flatMap((h) => {
    if (!ids.includes(h.id) || !owed([h], agent, talk).length) return [h]
    let to = h.to?.filter((c) => c != talk?.conversation)
    return to?.length ? [{ ...h, to, got: true }] : []
  })

// A map with `key` as its newest entry, holding the newest SESSIONS.
let newest = <T>(all: Record<string, T>, key: string, value: T) => {
  let { [key]: _, ...rest } = all
  return Object.fromEntries(
    [...Object.entries(rest), [key, value] as [string, T]].slice(-SESSIONS),
  )
}

type Held = { session: string; send: (frame: string) => void; end: () => void }

// A list a client cached, and the version its streams were last told of.
type Listed = Roster & { told?: string }

let TOOLS = 'notifications/tools/list_changed'

/** Whose list a call is compared with: its session's, or, for a client that
 * names none (every one since revision 2026-07-28), its agent's. */
export let holder = (
  { session, agent }: { session: string; agent?: string },
): string => session || (agent ? `agent:${agent}` : '')

/** How a {@link log} is built. */
export type LogOptions = {
  /** where it is kept */
  keys: Keys
  /** names the release being served, so a stream resuming on another hears
   * that the lists may have moved */
  mark: string
  /** what the keepalive is timed by (default: the runtime's) */
  clock?: Clock
}

/** One person's log. */
export type Log = {
  /** Attach a client's stream (`mcp-session-id`, `last-event-id`): what it
   * missed, then the line stays open. */
  attach(req: Request): Promise<Response>
  /** Keep a notification and send it to each open session once. Answers its
   * event id. */
  tell(news: News, key?: string): Promise<number>
  /** The line this session's next result would carry. Asking forgets nothing.
   * The client's open streams, and those that {@link Log.follow} it, are also
   * sent `tools/list_changed`, once for each list its tools moved to. */
  roster(asked: Asked): Promise<Heard>
  /** Hear the method of each notification meant for one client, by its
   * {@link holder}: for a stream held elsewhere. Answers what stops it. */
  follow(who: string, hear: (method: string) => void): () => void
  /** A result carried it: forget what it said. */
  said(said: Said): Promise<void>
  /** Hold a line for one agent's next result. */
  owe(reply: Reply): Promise<Queued>
  /** What one agent is owed. */
  owed(agent: string): Promise<Reply[]>
  /** Forget what one agent has received. */
  pay(agent: string, ids: string[], talk?: Talking): Promise<void>
  /** Answer {@link remote}'s requests, or nothing for a path not the log's. */
  serve(req: Request): Promise<Response | undefined>
  /** End every open stream. */
  close(): void
}

/** One person's log, over the storage its host lends. */
export let log = ({ keys, mark, clock = system }: LogOptions): Log => {
  // Only the open streams, oldest first, are lost with the process.
  let streams = new Set<Held>()
  let followers = new Set<{ who: string; hear: (method: string) => void }>()
  let kept: Kept | undefined
  let cool: (() => void) | undefined
  let lock = locks()

  let read = async () =>
    kept ??= await keys.get<Kept>('news') ?? { seq: 0, lines: [] }
  let listed = async () =>
    await keys.get<Record<string, Listed>>('listed') ?? {}
  let pending = async () => await keys.get<string[]>('pending') ?? []
  let replies = async () => await keys.get<Reply[]>('replies') ?? []
  let talks = async () =>
    await keys.get<Record<string, { agent: string; at: number }>>('talks') ?? {}
  let note = ({ agent, conversation }: Talking) =>
    lock('talks', async () => {
      let all = await talks()
      let was = all[conversation]
      let at = clock.now()
      if (was?.agent == agent && at - was.at < NOTED) return
      await keys.put('talks', newest(all, conversation, { agent, at }))
    })

  let warm = () => {
    cool ??= clock.after(BEAT, () => {
      cool = undefined
      for (let held of streams) held.send(': beat\n\n')
      if (streams.size) warm()
    })
  }
  let drop = (held: Held) => {
    if (!streams.delete(held)) return
    held.end()
    if (!streams.size) cool = void cool?.()
  }

  // Writes go through one chain: a writer takes one at a time, and the first
  // failure is the client having hung up.
  let opened = (session: string) => {
    let { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
    let bytes = new TextEncoder()
    let out = writable.getWriter()
    let tail = Promise.resolve()
    let held: Held = {
      session,
      send: (said) => {
        tail = tail.then(() => out.write(bytes.encode(said)))
          .catch(() => drop(held))
      },
      // What was sent before the end still arrives.
      end: () => void tail.then(() => out.close()).catch(() => {}),
    }
    return { held, readable }
  }

  // A release restarts the host and drops every stream, and nothing in a
  // resume says the server's own lists moved with it. So the log remembers the
  // release each session last heard from, and tells a stream resuming on
  // another that all three lists moved: to it alone, with no id, so no cursor
  // moves. A session never seen just listed fresh, and is remembered silently.
  let crossed = (held: Held) =>
    lock('spoke', async () => {
      let spoke = await keys.get<Record<string, string>>('spoke') ?? {}
      let was = spoke[held.session]
      if (was == mark) return
      for (let list of was == null ? [] : LISTS) {
        held.send(frame({ method: `notifications/${list}/list_changed` }))
      }
      await keys.put('spoke', newest(spoke, held.session, mark))
    })

  let self: Log = {
    attach: async (req) => {
      let last = req.headers.get('last-event-id')
      // No id is a client that has heard nothing. It lists its tools as it
      // connects, so it is owed nothing; `Number('')` would say 0, the top.
      let since = last ? Number(last) : NaN
      let { held, readable } = opened(req.headers.get('mcp-session-id') ?? '')
      held.send(': open\n\n')
      // Joined under the log's lock: a notification landing meanwhile is
      // either replayed or sent, never both and never neither.
      await lock('news', async () => {
        if (Number.isFinite(since)) {
          for (let line of (await read()).lines) {
            if (line.id > since) held.send(line.frame)
          }
        }
        streams.add(held)
        warm()
      })
      await crossed(held)
      return new Response(readable, {
        headers: {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          'x-accel-buffering': 'no',
        },
      })
    },

    tell: async (news, key) => {
      let { reply } = news
      if (reply) {
        await lock(
          'pending',
          async () => await keys.put('pending', [...await pending(), reply]),
        )
      }
      return await lock('news', async () => {
        let { id, next } = append(await read(), news, key)
        if (!next) return id
        await keys.put('news', next)
        kept = next
        // One copy per session, on its newest stream: the transport forbids
        // two. Streams naming no session cannot be told apart, so each hears.
        let sent = new Set<string>()
        for (let held of [...streams].reverse()) {
          if (held.session && sent.has(held.session)) continue
          sent.add(held.session)
          held.send(next.lines.at(-1)!.frame)
        }
        for (let { hear } of followers) hear(news.method)
        return id
      })
    },

    roster: async (asked) => {
      let { session, version, names, how, init } = asked
      // A session not recorded either just listed or names no session, and is
      // recorded silently. So is a release that moved the version alone.
      let who = holder(asked)
      let { line, tell } = await lock('listed', async () => {
        let all = await listed()
        let was = all[who]
        let line = was && stale(was, asked, how)
        // Told only once somebody hears: a stream between two connections is
        // told by the call after it is back.
        let tell = !!line && was.told != version &&
          ([...streams].some((held) => held.session == session) ||
            [...followers].some((each) => each.who == who))
        if (line ? init || tell : was?.version != version) {
          let next = line && !init
            ? { ...was, told: version }
            : { version, names }
          await keys.put('listed', newest(all, who, next))
        }
        return { line, tell }
      })
      // A client listing again tells the others that share its name. The
      // stream is its session's newest, as `tell` has it, and hears it with no
      // id, so no cursor moves. Streams naming no session cannot be told
      // apart, so each hears.
      if (tell) {
        let open = [...streams].filter((held) => held.session == session)
        for (let held of session ? open.slice(-1) : open) {
          held.send(frame({ method: TOOLS }))
        }
        for (let each of followers) if (each.who == who) each.hear(TOOLS)
      }
      if (init) return {}
      if (asked.talk) await note(asked.talk)
      let notices = await pending()
      let mine = owed(await replies(), asked.agent ?? '', asked.talk)
      // A reply may name a tool shipped since the client listed them.
      let said = [
        ...notices,
        ...mine.map((r) => r.line),
        ...mine.length && how && !line?.includes(how) ? [how] : [],
        ...line ? [line] : [],
      ].join('\n')
      return said
        ? {
          line: said,
          ...notices.length ? { notices } : {},
          ...mine.length ? { replies: mine.map((r) => r.id) } : {},
          ...line ? { moved: true } : {},
        }
        : {}
    },

    follow: (who, hear) => {
      let mine = { who, hear }
      followers.add(mine)
      return () => void followers.delete(mine)
    },

    said: async (
      { session, version, names, agent, notices, replies, talk },
    ) => {
      if (notices?.length) {
        await lock('pending', async () =>
          await keys.put(
            'pending',
            (await pending()).filter((n) => !notices.includes(n)),
          ))
      }
      if (replies?.length) await self.pay(agent ?? '', replies, talk)
      await lock('listed', async () => {
        let all = await listed()
        let who = holder({ session, agent })
        if (all[who]?.version == version) return
        await keys.put('listed', newest(all, who, { version, names }))
      })
    },

    owe: async (reply) => {
      let lately = Object.entries(await talks())
        .filter(([, t]) => clock.now() - t.at < LIVE)
      let to = reply.live
        ? lately.filter(([, t]) => sameName(t.agent, reply.agent))
          .map(([conversation]) => conversation)
        : []
      await lock(
        'replies',
        async () =>
          await keys.put(
            'replies',
            owing(await replies(), to.length ? { ...reply, to } : reply),
          ),
      )
      return {
        live: to.length,
        names: [...new Set(lately.map(([, t]) => t.agent))],
      }
    },
    owed: async (agent) => owed(await replies(), agent),
    pay: async (agent, ids, talk) => {
      await lock(
        'replies',
        async () =>
          await keys.put('replies', paid(await replies(), agent, ids, talk)),
      )
    },

    serve: async (req) => {
      let done = () => new Response(null, { status: 204 })
      switch (new URL(req.url).pathname) {
        case '/open':
          return await self.attach(req)
        case '/tell': {
          let news = await req.json() as News
          // A line for the next result is not deduplicated, so neither is the
          // notification beside it.
          let key = news.reply ? undefined : req.headers.get(IDEMPOTENCY)
          return Response.json({ id: await self.tell(news, key ?? undefined) })
        }
        case '/roster':
          return Response.json(await self.roster(await req.json() as Asked))
        case '/said':
          await self.said(await req.json() as Said)
          return done()
        case '/owe':
          return Response.json(await self.owe(await req.json() as Reply))
        case '/knocks': {
          let { agent, ids } = await req.json() as {
            agent: string
            ids?: string[]
          }
          if (ids) {
            await self.pay(agent, ids)
            return done()
          }
          let knocks = (await self.owed(agent))
            .map(({ id, line }) => ({ id, line }))
          return Response.json({ knocks }, {
            headers: { 'cache-control': 'private, no-store' },
          })
        }
      }
    },

    close: () => {
      for (let held of [...streams]) drop(held)
    },
  }
  return self
}

/** Sends a request to where one person's log is kept. It is made anew for each
 * try; `replayable` says a try that may have landed can be made again. */
export type Send = (
  request: () => Request,
  opts?: { replayable?: boolean },
) => Promise<Response>

/**
 * A held stream that ends when what is behind it breaks. The log is resumable,
 * so a break is not the client's failure: the stream ends as if the server
 * closed it, the client comes back with `Last-Event-ID`, and `lost` is told why.
 */
export let resumable = (
  body: ReadableStream<Uint8Array>,
  lost: (e: unknown) => unknown,
): ReadableStream<Uint8Array> => {
  let reader = body.getReader()
  // The client hung up: a read still pending has nobody left to go to.
  let over = false
  return new ReadableStream({
    pull: async (out) => {
      try {
        let read = await reader.read()
        if (over) return
        read.done ? out.close() : out.enqueue(read.value)
      } catch (e) {
        if (over) return
        await lost(e)
        out.close()
      }
    },
    cancel: (why) => {
      over = true
      return reader.cancel(why)
    },
  })
}

/** A person's log as the rest of the server reaches it. */
export type Remote = {
  /** The answer to a client's `GET`: its stream, resumed where it left off. */
  listen(req: Request, lost: (e: unknown) => unknown): Promise<Response>
  /** {@link Log.tell}. With a key, a send that did not land throws. */
  tell(news: News, key?: string): Promise<void>
  /** {@link Log.roster}, with whatever else the host's own door reads. */
  roster(asked: Asked): Promise<Heard>
  /** {@link Log.said}. */
  said(said: Said): Promise<void>
  /** {@link Log.owe}. It throws when the log did not take it. */
  owe(reply: Reply): Promise<Queued>
  /** What `agent` is owed, as `{knocks}`, or with ids, those received. */
  knocks(agent: string, ids?: string[]): Promise<Response>
}

/** One person's log, reached through `send`. */
export let remote = (send: Send): Remote => {
  let post = (
    door: string,
    body: unknown,
    { key, replayable }: { key?: string; replayable?: boolean } = {},
  ) =>
    send(() =>
      new Request(`http://wire/${door}`, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: key ? { [IDEMPOTENCY]: key } : undefined,
      }), { replayable })
  // An answer that is nothing but that it arrived.
  let landed = async (sent: Promise<Response>, what?: string) => {
    let r = await sent
    await r.body?.cancel()
    if (what && !r.ok) {
      throw new Error(`the log did not take the ${what} (${r.status})`)
    }
  }
  return {
    listen: async (req, lost) => {
      let held = await send(() =>
        new Request('http://wire/open', {
          headers: ['mcp-session-id', 'last-event-id'].flatMap((h) => {
            let said = req.headers.get(h)
            return said ? [[h, said] as [string, string]] : []
          }),
        })
      )
      return held.body ? new Response(resumable(held.body, lost), held) : held
    },
    tell: (news, key) =>
      news.reply || !key
        ? landed(post('tell', news))
        : landed(post('tell', news, { key, replayable: true }), 'notification'),
    roster: async (asked) => await (await post('roster', asked)).json(),
    said: (said) => landed(post('said', said)),
    owe: async (reply) => {
      let r = await post('owe', reply)
      if (r.ok && r.status != 204) return await r.json()
      await r.body?.cancel()
      // A log on the release before this one holds it and says nothing.
      if (r.ok) return { live: 0, names: [] }
      throw new Error(`the log did not take the reply (${r.status})`)
    },
    knocks: (agent, ids) =>
      post('knocks', { agent, ids }, { replayable: true }),
  }
}
