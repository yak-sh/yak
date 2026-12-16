// The agent door's other half: the stream a client leaves open to hear from
// the server between its own calls (T-32686, T-32734). Streamable HTTP gives
// a session two channels — the POST that carries a call and its reply, and a
// GET the client holds open as Server-Sent Events — and what goes down the
// GET is news the server has between calls: `notifications/<list>/
// list_changed` when an app of the person's own moves what they can reach
// (declared.ts), and the release news below (`crossed`) when the platform
// itself moved. The person's agent listed the tools once at connect; this is
// how it learns to list them again.
//
// The stream lives in a durable object, one per signed-in person — the
// McpAgent shape mcp.ts's header names, arrived at. The first cut queued the
// news in plain isolate memory, because a response body belongs to the
// request that made it and writing to it from the request that deployed the
// app would be "I/O on behalf of a different request". That works only when
// the deploy and the open stream land on the same isolate, which in
// production they rarely do. A Durable Object is one place: every request for
// this person is routed to this object, and the object's own I/O context owns
// the open streams, so the request that deployed the app can write to the
// stream the GET opened. Everything else stays stateless — a POST is still
// one call in, one JSON out, and this object is asked only for this.
//
// The news is a log, not a fanout: each line takes a monotonic event id, the
// last few are kept in the object's storage, and a stream that drops
// reconnects with `Last-Event-ID` and is handed what it missed (the MCP
// transport's resumability). So the object being evicted between two deploys
// costs nothing, and neither does a connection that blinked.
//
// The object also holds what each session listed at connect (`roster`,
// T-34277). A notification only reaches a client holding a stream and willing
// to act on it; the roster is how the same news reaches one that is not, as a
// line on the next tool result naming which tools moved. Both are per session,
// so both live here. So do the platform's answers to a support thread one of
// the person's agents opened (`Reply`, support-reply.ts): each rides that
// agent's next tool result, read or write, and is forgotten only once a
// result carried it.
//
// One log per person, one cursor per stream, and at most one copy of a line
// per session: the transport forbids broadcasting one message across two
// streams of the same session, while two sessions are two clients and each
// needs its own copy. A stream that names no session is a client that was
// never told an id, and every one of those hears — they cannot be told apart,
// and silence is the worse failure.
// The roster alone, not the package: its root carries the MCP SDK and zod,
// which a Wire waking to pass a line along never runs (T-37977).
import { rosterLine } from '@yaks/mcp/roster'
import { locks } from '@yaks/fp'
import {
  type Activity,
  ACTIVITY_LINE,
  ACTIVITY_WS,
  type ActivityApp,
  type OperatorLink,
} from '@yaks/platform/connected-activity'
import { activityWire } from '@yaks/platform/connected-activity-wire'
import { following, type Target } from '@yaks/feedback/session'
import { type Attempt, refusalWire } from '@yaks/platform/refusal-loop'
import { appendNews, type News } from '@yaks/platform/wire-news'
import { watched } from '@yaks/api/reached'
import { IDEMPOTENCY } from '@yaks/api/headers'
import { VERSION } from '@yaks/platform/running'
import type { Env } from './env.ts'
import { fetchOf } from '@yaks/platform/door'
import { caught, defect } from '@yaks/workerd/defects'
import { evicted, jittered } from '@yaks/durable-object/resets'
import {
  Durable,
  type Spec,
  type State as Durables,
} from '@yaks/durable-object/object'

// The slice of the Durable Object runtime this object touches, structurally,
// so `deno check` reads it without @cloudflare/workers-types.
type State = Durables
type Meta = { id?: string; timestamp?: string }

// How long a stream may sit quiet before it says something anyway, so the
// connection is not dropped as idle by whatever is in the middle.
let BEAT = 30_000

type Told = { method: string; params?: unknown; reply?: string }

// The tool list one session connected against (T-34277): its version and the
// names themselves, so what a later call compares against is not "it moved"
// but which tools moved. Recorded at `initialize` — the moment the client
// cached the list — and replaced when the session is told.
//
// It moves for one reason now (T-34541): a platform release. Nothing a person
// does touches it — an app made, a command declared, a word grown are all
// things the fixed roster already carries (declared.ts) — so a session is
// told its list is stale only when the names actually moved under it.
export type Roster = { version: string; names: string[] }
/** What one call asks of its session: the roster it holds, and the agent
 * holding it (mcp.ts `Who.agent`, '' for a client that named none). */
export type Asked = Roster & {
  session: string
  init?: boolean
  agent?: string
  activity?: Activity
}
// The line one reply would carry, and the owner notices and replies in it,
// which the reply that carried them hands back (`said`).
export type Heard = { line?: string; notices?: string[]; replies?: string[] }
export type Said = Asked & { notices?: string[]; replies?: string[] }

/**
 * A line held for a caller's next tool result. `agent` names the recipient,
 * by connector client name or the authenticated inbox of a local session.
 */
export type Reply = { agent: string; id: string; line: string }

// How many replies an agent may be owed at once: the newest are kept.
let OWED = 20

/**
 * The replies held, with `r` owed too: once, however often it is sent.
 *
 * ```ts
 * let r = { agent: 'claude-ai', id: 'm1', line: 'answered' }
 * owing(owing([], r), r)
 * // [r]
 * ```
 */
export let owing = (held: Reply[], r: Reply): Reply[] => {
  if (held.some((h) => h.agent == r.agent && h.id == r.id)) return held
  let mine = held.filter((h) => h.agent == r.agent)
  let dropped = new Set(mine.slice(0, Math.max(0, mine.length + 1 - OWED)))
  return [...held.filter((h) => !dropped.has(h)), r]
}

/** What `agent` is owed. */
export let owed = (held: Reply[], agent: string): Reply[] =>
  held.filter((h) => h.agent == agent)

/** The replies held, less those a reply to `agent` carried. */
export let paid = (held: Reply[], agent: string, ids: string[]): Reply[] =>
  held.filter((h) => h.agent != agent || !ids.includes(h.id))

type Held = {
  session: string
  send: (frame: string) => void
  end: () => void
}

let body = (told: Told) =>
  JSON.stringify({
    jsonrpc: '2.0',
    method: told.method,
    ...(told.params ? { params: told.params } : {}),
  })

// One SSE frame, with its id: the id is the cursor a reconnect resumes from,
// so it rides on every line the log keeps.
let framed = (id: number, told: Told) => `id: ${id}\ndata: ${body(told)}\n\n`

// And one with none, for what is said to a single stream and never logged
// (`crossed` below): a frame without an id leaves the cursor where it was.
let bare = (told: Told) => `data: ${body(told)}\n\n`

// The lists a platform release moves, in the release news `crossed` says.
let LISTS = ['tools', 'resources', 'prompts']

/**
 * What to say to a session holding `was` when the door now lists `now`: which
 * tool names moved, or nothing.
 *
 * ```ts
 * stale({ version: 'a', names: [] }, { version: 'b', names: [] })
 * // undefined — a release that moved nothing says nothing
 * ```
 */
export let stale = (was: Roster, now: Roster): string | undefined =>
  was.version == now.version ? undefined : rosterLine(was.names, now.names)

// How many sessions' last-spoken-for version the object keeps: a person's
// clients are few, and a session evicted early only hears one release's news
// a second time.
let KEPT = 64

export class Wire extends Durable {
  declare ctx: State
  // The release marker a resumed stream compares (T-33013): Cloudflare's
  // per-deploy version id, which the runtime mints fresh on every `wrangler
  // deploy` — so a deploy moves it with no file edit, which is the point. The
  // binding is absent under `wrangler dev` and the workerd probes, so it falls
  // back to the human VERSION there (which those never move either, so the
  // fallback stays quiet across their restarts).
  mark: string
  // The streams open right now, oldest first. This is the only thing here
  // that does not survive the object being evicted — which is what the log
  // in storage is for.
  streams = new Set<Held>()
  beat: ReturnType<typeof setInterval> | undefined
  // The log, read from storage once and held while the object lives.
  news: News | undefined
  #activity?: ReturnType<typeof activityWire>
  #refusals?: ReturnType<typeof refusalWire>
  #lock = locks()

  get activity() {
    return this.#activity ??= activityWire(this.keys, this.clock)
  }

  constructor(state: State, env: { CF_VERSION_METADATA?: Meta }) {
    super(state)
    this.mark = env?.CF_VERSION_METADATA?.id ?? VERSION
  }

  // What the package's object opens: the door below, and nothing else. A
  // caller on a later deploy is answered on the code this incarnation has
  // (running.ts).
  protected override specify = (): Spec => ({
    open: () =>
      Promise.resolve({
        serve: (req) => this.#serve(req),
        works: { activity: () => this.activity.expire() },
        subs: watched({
          watch: (line, sink) => {
            if (line == ACTIVITY_LINE) return this.activity.watch(sink)
            sink({ bundles: [], reset: true })
            return () => {}
          },
          tags: { request: 'wire activity' },
        }),
      }),
    report: (e, entry) => caught(e, { request: `wire ${entry}` }),
  })

  async log(): Promise<News> {
    if (this.news) return this.news
    let kept = await this.keys.get<News>('news')
    return this.news ??= kept ?? { seq: 0, lines: [] }
  }

  // The keepalive, one per object and only while someone is listening.
  warm() {
    if (this.beat != null) return
    this.beat = setInterval(() => {
      if (!this.streams.size) return this.cool()
      for (let held of this.streams) held.send(': beat\n\n')
    }, BEAT)
  }

  cool() {
    if (this.beat == null) return
    clearInterval(this.beat)
    this.beat = undefined
  }

  drop(held: Held) {
    if (!this.streams.delete(held)) return
    held.end()
    if (!this.streams.size) this.cool()
  }

  // A platform release replaces the Worker, restarts this object and drops
  // every open stream; the client resumes with `Last-Event-ID` and nothing
  // in that tells it the platform's own tools, resources, prompts and guide
  // pages moved with the release (T-33005). So the object remembers, per
  // session, the deploy `mark` it last spoke for: a stream attaching for a
  // session last spoken to under another release hears that all three lists
  // moved — said to this stream alone, without ids and off the log, so no
  // cursor moves and no other session hears a copy, keeping the transport's
  // one-copy-per-session rule. A session never seen is a client that just
  // initialized and listed fresh, so it is remembered silently — and the
  // nameless session is one key like any other, the best that can be done
  // for clients that cannot be told apart. The newest KEPT sessions are
  // what the map holds.
  async crossed(held: Held) {
    let spoke = await this.keys.get<Record<string, string>>(
      'spoke',
    ) ?? {}
    let was = spoke[held.session]
    if (was == this.mark) return
    if (was != null) {
      for (let list of LISTS) {
        held.send(bare({ method: `notifications/${list}/list_changed` }))
      }
    }
    delete spoke[held.session]
    spoke[held.session] = this.mark
    for (let old of Object.keys(spoke).slice(0, -KEPT)) delete spoke[old]
    await this.keys.put('spoke', spoke)
  }

  // What one session is holding, against what this door lists now (T-34277),
  // and the owner notices waiting for a reply — an owner who was offline may
  // reconnect without the cursor that replays news (T-62797): the line the
  // next reply carries, once per changed set. Asking forgets nothing, and
  // the reply that carried the line says so (`said` below). Two replies in
  // flight at once may both carry it.
  //
  // `init` is the client caching the list at connect: recorded, never
  // compared. A session never recorded here is recorded silently: it either
  // just listed, or it is a client that sends no session id at all, and those
  // cannot be told apart from each other. So is a release that moved the
  // version and no name, which leaves nothing to tell.
  async roster(asked: Asked): Promise<Heard> {
    if (asked.activity) {
      let keeping = this.activity.start(asked.activity).catch((error) =>
        caught(error, { request: 'wire activity start' })
      )
      if (this.ctx.waitUntil) this.ctx.waitUntil(keeping)
      else await keeping
    }
    let all = await this.listed()
    let was = all[asked.session]
    let line = was && !asked.init ? stale(was, asked) : undefined
    if (asked.init || !line && was?.version != asked.version) {
      await this.keep(all, asked)
    }
    if (asked.init) return {}
    let notices = await this.keys.get<string[]>('pending') ?? []
    let replies = owed(await this.replies(), asked.agent ?? '')
    let text = [
      ...notices,
      ...replies.map((r) => r.line),
      ...line ? [line] : [],
    ].join('\n')
    return text
      ? {
        line: text,
        ...notices.length ? { notices } : {},
        ...replies.length ? { replies: replies.map((r) => r.id) } : {},
      }
      : {}
  }

  // A reply carried the line: the notices and replies on it are forgotten,
  // and the roster it told the session about is the one the session holds
  // now, so a client that never reconnects is told about the next move and
  // not this one again.
  async said(said: Said): Promise<void> {
    if (said.notices?.length) {
      let pending = await this.keys.get<string[]>('pending') ?? []
      await this.keys.put(
        'pending',
        pending.filter((n) => !said.notices!.includes(n)),
      )
    }
    if (said.replies?.length) {
      await this.#pays(said.agent ?? '', said.replies)
    }
    let all = await this.listed()
    if (all[said.session]?.version != said.version) await this.keep(all, said)
  }

  async replies(): Promise<Reply[]> {
    return await this.keys.get<Reply[]>('replies') ?? []
  }

  async #pays(agent: string, ids: string[]): Promise<void> {
    await this.#lock('replies', async () => {
      await this.keys.put('replies', paid(await this.replies(), agent, ids))
    })
  }

  // A reply one of the person's agents is owed, kept until a reply to that
  // agent carries it.
  async owe(reply: Reply): Promise<void> {
    await this.#lock('replies', async () => {
      await this.keys.put('replies', owing(await this.replies(), reply))
    })
  }

  async listed(): Promise<Record<string, Roster>> {
    return await this.keys.get<Record<string, Roster>>('listed') ?? {}
  }

  async #sessionApp(req: Request, url: URL): Promise<Response> {
    let key = 'session-apps'
    let read = async () =>
      await this.keys.get<Record<string, Target>>(key) ?? {}
    if (req.method == 'GET') {
      return Response.json(
        (await read())[url.searchParams.get('session') ?? ''] ?? null,
      )
    }
    let { session, target } = await req.json() as {
      session: string
      target: Target
    }
    await this.#lock(key, async () => {
      let held = await read()
      let next = following(held, session, target, KEPT)
      if (held != next) await this.keys.put(key, next)
    })
    return new Response(null, { status: 204 })
  }

  // One session's roster, recorded as the newest of the KEPT.
  async keep(all: Record<string, Roster>, held: Asked) {
    delete all[held.session]
    all[held.session] = { version: held.version, names: held.names }
    for (let old of Object.keys(all).slice(0, -KEPT)) delete all[old]
    await this.keys.put('listed', all)
  }

  // A client attaching its stream: what it missed, then the line stays open.
  // `Last-Event-ID` is the last id it saw; absent, it has seen nothing and is
  // handed nothing, because a client that never listened lists its tools at
  // connect anyway.
  async attach(req: Request): Promise<Response> {
    let session = req.headers.get('mcp-session-id') ?? ''
    // No `Last-Event-ID` is a client that has seen nothing, not one asking
    // from the top: it lists its tools at connect, so the log is not its
    // business. `Number('')` is 0, which is why this is not one expression.
    let last = req.headers.get('last-event-id')
    let since = last ? Number(last) : NaN
    let { readable, writable } = new TransformStream()
    let bytes = new TextEncoder()
    let out = writable.getWriter()
    // Writes are serialized through one chain: a writer takes one write at a
    // time, and the first failure is the client having let go.
    let tail = Promise.resolve()
    let held: Held = {
      session,
      send: (frame) => {
        tail = tail
          .then(() => out.write(bytes.encode(frame)))
          .catch(() => this.drop(held))
      },
      end: () => void out.close().catch(() => {}),
    }
    this.streams.add(held)
    this.warm()
    // A comment frame is nothing to a client and proof to the one holding it
    // that the stream is live.
    held.send(': open\n\n')
    if (Number.isFinite(since)) {
      for (let line of (await this.log()).lines) {
        if (line.id > since) held.send(line.frame)
      }
    }
    await this.crossed(held)
    return new Response(readable, {
      headers: {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        'x-accel-buffering': 'no',
      },
    })
  }

  // One JSON-RPC notification: onto the log, then out to whoever is here. A
  // notification has no id and takes no reply, so nothing waits on delivery —
  // the log is what makes it arrive anyway.
  async tell(told: Told, key?: string): Promise<Response> {
    if (told.reply) {
      let pending = await this.keys.get<string[]>('pending') ?? []
      await this.keys.put('pending', [...pending, told.reply])
    }
    let kept = await this.log()
    let { id, next } = appendNews(
      this.news ?? kept,
      (id) => framed(id, told),
      key,
    )
    if (!next) return Response.json({ id })
    this.news = next
    try {
      await this.keys.put('news', next)
    } catch (error) {
      if (this.news == next) this.news = undefined
      throw error
    }
    let frame = next.lines.at(-1)!.frame
    let sent = new Set<string>()
    // Newest stream first, so a session that reconnected hears on the
    // connection it is actually holding.
    for (let held of [...this.streams].reverse()) {
      if (held.session && sent.has(held.session)) continue
      if (held.session) sent.add(held.session)
      held.send(frame)
    }
    return Response.json({ id })
  }

  async #serve(req: Request): Promise<Response> {
    let url = new URL(req.url)
    let path = url.pathname
    if (path == '/open') return this.attach(req)
    if (path == '/tell') {
      let told = await req.json() as Told
      return this.tell(
        told,
        told.reply ? undefined : req.headers.get(IDEMPOTENCY) ?? undefined,
      )
    }
    if (path == '/roster') {
      return Response.json(await this.roster(await req.json() as Asked))
    }
    if (path == '/said') {
      await this.said(await req.json() as Said)
      return new Response(null, { status: 204 })
    }
    if (path == '/owe') {
      await this.owe(await req.json() as Reply)
      return new Response(null, { status: 204 })
    }
    if (path == '/knocks') {
      let { agent, ids } = await req.json() as { agent: string; ids?: string[] }
      if (ids) {
        await this.#pays(agent, ids)
        return new Response(null, { status: 204 })
      }
      let knocks = owed(await this.replies(), agent).map(({ id, line }) => ({
        id,
        line,
      }))
      return Response.json({ knocks }, {
        headers: { 'cache-control': 'private, no-store' },
      })
    }
    if (path == '/activity/finish') {
      await this.activity.finish(await req.json() as Activity)
      return new Response(null, { status: 204 })
    }
    if (path == '/session/app') return this.#sessionApp(req, url)
    if (path == '/refusal') {
      this.#refusals ??= refusalWire(this.keys, Date.now)
      return Response.json(await this.#refusals(await req.json() as Attempt))
    }
    if (path == '/activity/erase') {
      await this.activity.erase()
      return new Response(null, { status: 204 })
    }
    if (path == ACTIVITY_WS && req.headers.get('upgrade') == 'websocket') {
      return this.accept(req)
    }
    if (path == '/activity/call') {
      let id = url.searchParams.get('id')
      let step = (await this.activity.snapshot()).find((step) => step.id == id)
      return Response.json(step?.operator ?? step?.app ?? null)
    }
    if (path == '/activity/viewer') {
      let { call, ref } = await req.json() as { call: string; ref?: string }
      await this.activity.viewer(call, ref ? { ref } : undefined)
      return new Response(null, { status: 204 })
    }
    return new Response('not found', { status: 404 })
  }
}

// The person's own object. The kernel builds the name and it is the person's
// eid, never anything a client says: who is asking was settled by identity.ts
// before anything here is reached, and a session id only picks a stream
// within the person it already belongs to.
export let wireOf = (env: Env, person: string) =>
  fetchOf(env.WIRE, person, jittered(env.CLOCK))

/**
 * A held stream that ends when the object behind it does. Every deploy resets
 * the Wire, and so does a `wrangler tail` starting, and the body breaks under
 * the client. The log is resumable, so that is not a failure: the stream ends
 * as if the server closed it, and the client comes back with `Last-Event-ID`
 * for what it missed. A break for any other reason ends it the same way and is
 * told to `lost`.
 */
export let resumable = (
  body: ReadableStream<Uint8Array>,
  lost: (e: unknown) => unknown,
): ReadableStream<Uint8Array> => {
  let reader = body.getReader()
  // The client hung up: a read still pending ends there, with nobody left to
  // hand it to, and a stream the reader cancelled is not ours to close.
  let over = false
  return new ReadableStream({
    pull: async (out) => {
      try {
        let read = await reader.read()
        if (over) return
        read.done ? out.close() : out.enqueue(read.value)
      } catch (e) {
        if (over) return
        // The object went away under it: reset, or the connection to it lost
        // with it (@yaks/durable-object `evicted`).
        if (!evicted(e)) await lost(e)
        out.close()
      }
    },
    cancel: (why) => {
      over = true
      return reader.cancel(why)
    },
  })
}

// The GET's answer: this person's stream, resumed where the client says it
// left off.
export let listen = async (env: Env, person: string, req: Request) => {
  let held = await wireOf(env, person)(
    () =>
      new Request('http://wire/open', {
        headers: Object.fromEntries(
          ['mcp-session-id', 'last-event-id']
            .map((h) => [h, req.headers.get(h)])
            .filter(([, v]) => v) as [string, string][],
        ),
      }),
  )
  if (!held.body) return held
  let lost = (e: unknown) => defect(e, { request: 'mcp stream' })
  return new Response(resumable(held.body, lost), held)
}

// One JSON body to the person's object, at one of its doors.
let posted = (
  env: Env,
  person: string,
  door: string,
  body: unknown,
  replayable?: boolean,
  key?: string,
) =>
  wireOf(env, person)(
    () =>
      new Request(`http://wire/${door}`, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: key ? { [IDEMPOTENCY]: key } : undefined,
      }),
    { replayable },
  )

// And one whose answer is nothing but that it arrived.
let sent = async (env: Env, person: string, door: string, body: unknown) => {
  let r = await posted(env, person, door, body)
  await r.body?.cancel()
}

export let repeatedRefusal = async (
  env: Env,
  person: string,
  attempt: Attempt,
): Promise<boolean> => {
  let r = await posted(env, person, 'refusal', attempt)
  if (!r.ok) {
    await r.body?.cancel()
    // A Wire still on the previous release has no refusal endpoint yet.
    if (r.status == 404) return false
    throw new Error(`Wire refusal tracking returned ${r.status}`)
  }
  return await r.json()
}

// The roster a session is holding, against the one this door lists now, and
// the owner notices waiting: the line a reply would carry, which the reply
// that does carry it hands back (`said`). `init` records what a client just
// cached instead of comparing. It lives on the same object as the stream
// because a session's durable state is one thing, and because a session that
// hears the notification on its stream and one that hears the line on a reply
// are the same session.
export let rostered = async (
  env: Env,
  person: string,
  asked: Asked,
): Promise<Heard> => await (await posted(env, person, 'roster', asked)).json()

// What a reply carried, for the object to forget.
export let said = (env: Env, person: string, said: Said): Promise<void> =>
  sent(env, person, 'said', said)

/** A reply one of `person`'s agents is owed, for its next tool result to
 * carry. It throws when the object did not take it, so the caller tries
 * again. */
export let owe = async (env: Env, person: string, reply: Reply) => {
  let r = await posted(env, person, 'owe', reply)
  await r.body?.cancel()
  if (!r.ok) throw new Error(`the Wire did not take the reply (${r.status})`)
}

/** Read or acknowledge the queued notices for a caller's authenticated inbox. */
export let knocksAt = (
  env: Env,
  person: string,
  recipient: string,
  ids?: string[],
) => posted(env, person, 'knocks', { agent: recipient, ids }, true)

let activityChange = async (
  env: Env,
  person: string,
  path: string,
  body: unknown,
) => {
  let r = await posted(
    env,
    person,
    `activity/${path}`,
    body,
    path != 'viewer' || undefined,
  )
  await r.body?.cancel()
  if (!r.ok) throw new Error(`Wire activity ${path} returned ${r.status}`)
}

export let activityFinished = (env: Env, person: string, step: Activity) =>
  activityChange(env, person, 'finish', step)

export let rememberApp = async (
  env: Env,
  person: string,
  session: string,
  target: Target,
): Promise<void> => {
  if (!env.WIRE) return
  try {
    let r = await posted(env, person, 'session/app', { session, target }, true)
    await r.body?.cancel()
    if (!r.ok) throw new Error(`Wire app context write returned ${r.status}`)
  } catch (error) {
    caught(error, { request: 'mcp session app write' })
  }
}

export let lastApp = async (
  env: Env,
  person: string,
  session: string,
): Promise<Target | null> => {
  if (!env.WIRE) return null
  try {
    let r = await wireOf(env, person)(() =>
      new Request(
        `http://wire/session/app?session=${encodeURIComponent(session)}`,
      )
    )
    if (!r.ok) {
      await r.body?.cancel()
      throw new Error(`Wire app context read returned ${r.status}`)
    }
    return await r.json()
  } catch (error) {
    caught(error, { request: 'mcp session app read' })
    return null
  }
}

export let eraseActivity = (env: Env, person: string) =>
  activityChange(env, person, 'erase', null)

/** The private Operator link, looked up afresh in the caller's Wire. */
export let activityCall = async (env: Env, person: string, id: string) => {
  let response = await wireOf(env, person)(() =>
    new Request(`http://wire/activity/call?id=${encodeURIComponent(id)}`)
  )
  if (!response.ok) {
    throw new Error(`Wire activity lookup returned ${response.status}`)
  }
  return response.json() as Promise<OperatorLink | ActivityApp | null>
}

/** Attach a browser-service reference to the initiating call, or remove it. */
export let activityViewer = (
  env: Env,
  person: string,
  call: string,
  ref?: string,
) => activityChange(env, person, 'viewer', { call, ref })

// News for one person, whether or not they are listening this second.
export let told = (
  env: Env,
  person: string,
  method: string,
  params?: unknown,
  { reply, key }: { reply?: string; key?: string } = {},
): Promise<void> => {
  let send = { method, params, reply }
  if (reply || !key) return sent(env, person, 'tell', send)
  return posted(env, person, 'tell', send, true, key).then(async (r) => {
    await r.body?.cancel()
    if (!r.ok) {
      throw Error(`the Wire did not take the notification (${r.status})`)
    }
  })
}
