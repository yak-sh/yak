import type { Calling } from '@yaks/operator/operator-calling'
import type { HistoryAsked } from '@yaks/operator/operator-history'
import type { Pressing } from '@yaks/operator/operator-press'
import type { Inspecting } from '@yaks/operator/operator-inspect'
import type { Said } from '@yaks/connector/person-said'
import type { Joining } from '@yaks/operator/operator-join'
import type { Acting } from '@yaks/dashboard/updates-act'
import type { Sending } from '@yaks/operator/operator-send'
import type { Confirming } from '@yaks/operator/operator-consent'
import { recordTurn } from './operator-timing.ts'
// A space's Operator's object: one Durable Object per space, named by its
// eid, holding the Operator's store (operator-store.ts) and running its work
// (operator.ts), with the pages watching it on WebSockets. The class keeps
// its first name, Builder, which the Worker's binding and every object
// already made are known by.
import { chatApp, threadChat } from '@yaks/operator/operator-replies'
import type { Live } from '@yaks/operator/operator-live-door'
import type { OperatorStore } from '@yaks/operator/operator-store'
import {
  CLAIM,
  workerDoor,
  workerPath,
} from '@yaks/operator/operator-worker-door'
import type { Press } from './operator-approvals.ts'
import {
  type Hibernation,
  queryMemory,
  QueryPage,
  sharedReads,
  type Wire,
} from '@yaks/durable-object'
import {
  clearStorage,
  type DurableStorage,
  freely,
} from '@yaks/durable-object/sql'
import { type Alarms, RETRY, tick } from '@yaks/durable-object/alarm'
import { heaviest, meter } from '@yaks/durable-object/ceiling'
import { Durable, type Spec } from '@yaks/durable-object/object'
import { once } from '@yaks/fp'
import { type Level, writes } from '@yaks/member'
import { directory } from './directory.ts'
import { onceRead, restart, type Restartable } from '@yaks/directory/running'
import * as dirPart from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import type { Settings } from './operator-settings.ts'
import type { Env } from './env.ts'
import { caught, refusing, stopped } from '@yaks/workerd/defects'
import { refuse } from '@yaks/api/refuse'
import {
  elapsed,
  hop,
  reported,
  type Tally,
  tallying,
} from '@yaks/workerd/hops'
import { headed } from '@yaks/workerd/upgrade'
import {
  type Browsers,
  browsers,
  type Lent,
} from '@yaks/operator/operator-browser'
import { offered } from '@yaks/extension/wire'
import { managePath } from '@yaks/platform/routes'
import type { Reading } from '@yaks/operator/operator-reading'
import type { Handoff } from '@yaks/operator/operator-handoff'
import { HEARD, WAKE, WARM } from '@yaks/store/door'
import { WORKER_VERSION } from '@yaks/workerd/worker-version'
import { type Tab, tabSaid, tabsState } from '@yaks/notify/whereabouts'
import { COPY, copying } from './store-copy.ts'
import { GRAPH, type Graphed } from './operator-graph.ts'
import { operatorVectors } from './operator-vectors.ts'
import {
  type Bookmarked,
  bookmarks,
  RESTORING,
} from '@yaks/durable-object/bookmarks'
import {
  askedBy,
  NOBODY,
  NOT_A_WRITER,
  OWED,
  paged,
  READY,
  SEATED,
  seatOf,
  SPACE,
} from './build-door.ts'
import { keyed, keysOn } from './platform-keys.ts'

/**
 * The slice of a `DurableObjectState` this object needs: its SQLite, and its
 * hibernatable sockets. A Worker's own `DurableObjectState` satisfies it —
 * both halves are @yaks/durable-object's own types, and its `conform.ts` is
 * where they are held to the runtime's.
 *
 * This class is NOT in workers/yak/conform.ts beside the Store, and cannot be:
 * it runs the Operator, so the whole kernel is in its module graph, and that gate
 * is checked with no Deno anywhere in scope (door.ts). What is Cloudflare's
 * here is the socket slice above, which is checked where it is declared.
 */
export type State = Hibernation & Restartable & {
  storage: DurableStorage & {
    // The one way to empty an object: dropping the tables leaves metadata
    // behind, and an object whose storage is empty ceases to exist. It is what
    // a deleted space's conversation goes through ({@link Builder.wipe}), the
    // same call the Store makes for the same reason (graph.ts).
    deleteAll(): Promise<void>
  } & Alarms
  // Work still going after an answer or an alarm returns: an object's own
  // keeps it running, and a test's platform waits on it (`settled`).
  waitUntil?(work: Promise<unknown>): void
}

// What a page reading the Operator's store says of its tab (@yaks/notify
// `tabSaid`), none for any other frame.
let tabOf = (data: string | ArrayBuffer) => {
  try {
    let said = JSON.parse(String(data))
    let tab = tabSaid(said)
    return tab && { tab, warm: said.warm === true }
  } catch { /* not a tab's say */ }
}

// A page reading the Operator's store (operator-api.ts), where its tab is,
// once it said, and who lends their browser through it, once it said that
// (@yaks/operator/operator-browser).
type Paged = {
  read?: { person?: string; administrative?: boolean }
  tab?: Tab
  lends?: Lent
}

let storeParts = () =>
  Promise.all([
    import('./operator-store.ts'),
    import('@yaks/durable-object/alarm'),
    import('./operator-host.ts'),
    import('./operator-api.ts'),
    import('@yaks/operator/operator-watches'),
    import('@yaks/operator/operator-tasks'),
  ])

// The rows an alarm work reads that are logged however briefly it ran: what
// holds the object for most of a second over its own SQLite.
let HEAVY = 100_000

export class Builder extends Durable {
  #ctx: State
  #env: Env
  #operator?: Promise<import('./operator-lent.ts').Operator>
  // What a read of the Operator needs, made without it (`#stored`), and its
  // store's @yaks/api door (operator-api.ts).
  #store?: Promise<
    Pick<import('./operator-lent.ts').Operator, 'store' | 'named'> & {
      door: ReturnType<typeof import('./operator-api.ts').operatorApi>
    }
  >
  // What the pages watching the Operator are told, once it is at work.
  #frames?: ReturnType<typeof import('./operator-host.ts').operatorFrames>
  #arming?: Promise<void>
  // Those waiting in this object on its store's commits, each told as one
  // lands (operator-conversations.ts `settled`).
  #heard = new Set<() => void>()
  #revivals = 0
  // When the Operator's work stops starting runs. While a run is going, a
  // write starts more only within this slice, so a chain of runs doesn't go on
  // inside one event; the alarm it arms opens the next.
  #until = 0
  // What this incarnation takes up from the one before it (`#stored`), on a
  // wake or its alarm, which nobody waits on: every answer it gives meanwhile
  // says so (build-door.ts `OWED`), and its caller wakes it once it has the
  // answer.
  #owed?: () => void
  // The answers this incarnation is giving now, until each has been read.
  #asked = 0
  // Which of those are wakes: nobody waits on one, so it holds no work back.
  #waking = 0
  // What the object's large reads hold together, through body delivery: a
  // conversation, which can retain transcript rows, helper histories and its
  // rendered reply at once, and the admin's queries (`GRAPH`), whose answer
  // has no bound of its own. An unbounded one read whole was more than the
  // isolate could hold, and it was reset with every request it served.
  #reads = queryMemory(() => this.#ctx.storage, onceRead, {
    admitting: (wait) => elapsed('admission_wait', wait),
  })
  // Conversation reads under way, each shared by every caller asking the
  // same one meanwhile: two drawings of one large conversation at once,
  // beside the Operator's turn, overran the isolate's memory (bug b61fedd7).
  #drawing = sharedReads()
  // The browsers people lend the Operator, and the calls asked of them that
  // wait for an answer: in memory, as the step waiting on one is.
  #lent: Browsers<Wire>

  constructor(ctx: State, env: Env) {
    // What it opens is the Operator, whose works its alarm runs; what its
    // statements may cost before it stops until a window ends is its
    // storage's ceiling.
    super(ctx)
    this.#ctx = ctx
    this.ceiling
    // The Operator holds the overlay while it works so it sees refreshed
    // provider keys. Reads of its store need only the Worker bindings.
    this.#env = keysOn(env)
    this.#lent = browsers(
      () => ctx.getWebSockets(),
      (ws) => (ws.deserializeAttachment() as Paged | null)?.lends ?? null,
      (held) => this.#writes(held),
      env.CLOCK,
    )
  }

  /** The class serves one kind of the Worker's `stacks`, so none is kept. */
  override get kind() {
    return 'space'
  }

  /**
   * The Operator's store, gone, and the object born again on the spot
   * (T-34371). This is what a deleted space takes with it: what its Operator
   * keeps lives in this object's own SQLite and nowhere else, so the directory
   * tombstone that buries every app, deploy and membership of the space
   * cannot reach it — `/privacy` says a closed space takes its things with it,
   * and erase.ts calls this so the sentence is true.
   *
   * Idempotent, because a delete that died halfway is finished by asking
   * again (erase.ts order): emptying an empty object empties it again.
   *
   * The incarnation ends with it once `/wipe` has answered: what it opened
   * (the Operator's store, the alarm's works, a step under way) holds a
   * driver that knew the file before `deleteAll`, and would go on reading
   * tables that are gone ("no such table: server_meta", T-222). Its alarm
   * goes too, so no incarnation wakes to plant a store for a space that no
   * longer exists. A stand-in that cannot restart forgets what it opened here
   * instead.
   *
   * The sockets are left where they are: a page still holding one is watching
   * a space that no longer exists, and its next request is refused there.
   */
  async wipe() {
    let ctx = this.#ctx
    this.#owed = undefined
    await ctx.storage.deleteAlarm?.()
    await clearStorage(ctx.storage)
    this.#operator = undefined
    this.#store = undefined
    this.#frames = undefined
  }

  /**
   * The object's door: the Operator's requests, its pages' sockets, and the
   * wipe a space's death asks for. Who is asking is the kernel's word (the
   * kernel vouches it the way it vouches a store request): this object is
   * never reached from the internet. An answer carries what its work cost the
   * caller's Server-Timing: the round trips and waits behind it, as a store's
   * carries them (hops.ts `reported`, door.ts `metered`).
   */
  override fetch(request: Request): Promise<Response> {
    // Timed as the object's own entries are (@yaks/durable-object `Lag`), so
    // a hold that began before this request is heard as it starts, and one
    // it computes is heard with it running (bug c02ee7b4).
    let { pathname } = new URL(request.url)
    return this.timed(
      `${request.method} ${pathname}`,
      () => this.#fetch(request),
    )
  }

  async #fetch(request: Request): Promise<Response> {
    let arrived = Date.now()
    let cold = !this.#store
    let url = new URL(request.url)
    // A warm start has no answer to protect from the Operator's work.
    if (url.pathname == WARM) {
      if (request.headers.get('x-yak-kernel') != '1') return no(403, NOBODY)
      let [{ operatorPlan }] = await storeParts()
      await operatorPlan()
      return new Response(null, { status: 204 })
    }
    let tally: Tally = new Map()
    this.#asked++
    let waking = url.pathname == WAKE
    if (waking) this.#waking++
    let answer
    try {
      answer = await tallying(
        tally,
        () => this.#answer(request, url, arrived, cold),
      )
    } catch (e) {
      // An object past the rows it may read or write (@yaks/durable-object
      // `bounded`) answers how long to wait, at whichever door met it.
      if (!stopped(e)) {
        this.#gone(waking)
        throw e
      }
      answer = refuse(e)
    }
    let headers = new Headers(answer.headers)
    for (let [name, value] of Object.entries(reported(tally))) {
      headers.set(name, value)
    }
    if (this.#owed) headers.set(OWED, '1')
    // Under way until its caller has read it (`onceRead`).
    return onceRead(headed(answer, headers), () => this.#gone(waking))
  }

  #gone(waking: boolean) {
    this.#asked--
    if (waking) this.#waking--
  }

  async #answer(
    request: Request,
    url: URL,
    arrived: number,
    cold: boolean,
  ): Promise<Response> {
    if (url.pathname == READY && request.method == 'POST') {
      if (request.headers.get('x-yak-kernel') != '1') return no(403, NOBODY)
      let { on, person } = await request.json() as {
        on: 'machine' | 'funds'
        person?: string
      }
      let { store } = await this.#stored()
      let { resumeWaiting } = await import('@yaks/operator/operator-wait')
      await resumeWaiting(store.g, on, { person })
      await this.#arming
      return new Response(null, { status: 204 })
    }
    // What the space's workers claim its runs through, and read its rows whole
    // by: the kernel's alone. A space in the trash starts nothing.
    if (
      workerPath(url.pathname) && request.headers.get('x-yak-kernel') == '1'
    ) {
      try {
        if (url.pathname == CLAIM && !await this.#standing()) {
          return Response.json([])
        }
        let { store } = await this.#stored()
        return await workerDoor(store, request, this.#live(store)) ??
          no(404, 'no route')
      } catch (error) {
        if (stopped(error)) throw error
        return refuse(error, request)
      }
    }
    if (url.pathname == WAKE) {
      if (request.headers.get('x-yak-kernel') != '1') return no(403, NOBODY)
      // A stopped object answers its wake with how long to wait, as any read
      // there would (stopped_test.ts), before the 204 claims the work.
      let stop = this.ceiling.refusal(false)
      if (stop) throw stop
      // The caller wakes us again once it has any other answer still under
      // way. The store opens behind the answer, and the owed work starts once
      // it has: a slow backfill or directory read holds no 204 (T-11101).
      // Claimed before the hand-off, so the work runs even where a context
      // has no waitUntil: the optional call must not skip building it.
      let owed = this.#stored()
        .then(() => {
          if (this.#asked == this.#waking) this.#resume()
        })
        .catch((e) => {
          if (!stopped(e)) caught(e, { request: 'operator wake' })
        })
      this.#ctx.waitUntil?.(owed)
      return new Response(null, { status: 204 })
    }
    // An app a subscription watches committed (graph.ts `#herald`): each
    // subscription over the space looks again a beat later. Nobody watching
    // the space is said with 410, so the app stops telling.
    if (url.pathname == HEARD && request.method == 'POST') {
      if (request.headers.get('x-yak-kernel') != '1') return no(403, NOBODY)
      let { store } = await this.#stored()
      let { heard } = await import('@yaks/operator/operator-schedules')
      let at = await heard(store, false)
      if (at != null) await this.clock.arm(at)
      return new Response(null, { status: at == null ? 410 : 204 })
    }
    // A seat in the space moved (@yaks/directory/seats-effects): what
    // reads its members looks again, as on `HEARD`, and each page's socket
    // holds its person's seat as it is now. A socket never reads its seat
    // on a frame, so this is how one taken away closes it.
    if (url.pathname == SEATED && request.method == 'POST') {
      if (request.headers.get('x-yak-kernel') != '1') return no(403, NOBODY)
      let { store, door } = await this.#stored()
      let { heard } = await import('@yaks/operator/operator-schedules')
      let [at] = await Promise.all([heard(store, false), door.reseat()])
      if (at != null) await this.clock.arm(at)
      return new Response(null, { status: 204 })
    }
    if (url.pathname == '/revive') {
      if (request.headers.get('x-yak-kernel') != '1') return no(403, NOBODY)
      this.#revivals++
      // A restore puts back an alarm nothing scheduled.
      await this.clock.renew()
      await this.clock.arm(Date.now())
      return new Response(null, { status: 204 })
    }
    if (url.pathname == '/wipe') {
      // Nobody's but the kernel's, and no person's at all: the space is being
      // deleted and there may be no membership left to read. The header cannot
      // arrive from outside — `joining` strips it from the request it carries
      // over, the way door.ts strips it at a store's door.
      if (request.headers.get('x-yak-kernel') != '1') return no(403, NOBODY)
      await this.wipe()
      // Restarted before the kernel has its answer, the object fails the
      // wipe that asked, and the space's deletion with it.
      return onceRead(
        Response.json({ ok: true }),
        () => restart(this.#ctx, WIPED),
      )
    }
    // Where the Operator's storage is, and putting it back there
    // (bookmarks.ts, recover.ts): store_restore with `operator`. The kernel's
    // alone, as an app store's is.
    if (url.pathname == '/restore') {
      if (request.headers.get('x-yak-kernel') != '1') return no(403, NOBODY)
      let store = `operator ${request.headers.get(SPACE) ?? ''}`
      return bookmarks(
        this.#ctx.storage as Bookmarked,
        request,
        (e) => caught(e, { request: 'restore', store }),
      )
    }
    // The restart that wakes a restored object at its bookmark: this request
    // is failed by it, and the caller reads that as done (recover.ts).
    if (url.pathname == '/restart' && request.method == 'POST') {
      if (request.headers.get('x-yak-kernel') != '1') return no(403, NOBODY)
      restart(this.#ctx, RESTORING)
      return Response.json({ ok: true })
    }
    if (url.pathname == COPY) {
      // The platform's admin's, through the kernel (sweep.ts): a read of the
      // file as it stands, made by no Operator, counted and never stopped.
      if (request.headers.get('x-yak-kernel') != '1') return no(403, NOBODY)
      return copying(freely(this.#ctx.storage), await request.json())
    }
    // The platform's admin reading or writing the Operator's store, through
    // the kernel (sweep.ts `graphing`): a query, or bundles applied as the
    // admin, through the store's own rules, journal and trash.
    // The answer names the version this object runs, which can be older than
    // the one deployed.
    if (url.pathname == GRAPH) {
      if (request.headers.get('x-yak-kernel') != '1') return no(403, NOBODY)
      let running = this.#env.CF_VERSION_METADATA?.id
      let headers = running ? { [WORKER_VERSION]: running } : undefined
      let asked = await request.json() as Graphed
      let { store } = await this.#stored()
      try {
        if (asked.bundles) {
          let by = { by: asked.by }
          return Response.json(
            await store.g.apply(
              asked.bundles.map((b) => ({ ...b, $actor: by })),
              { check: asked.check },
            ),
          )
        }
        let { parse, whole } = await import('@yaks/query')
        let { aggregate, reduced } = await import('@yaks/graph/read')
        let line = whole(asked.q ?? '')
        let op = aggregate(parse(line))
        return await this.#reads(
          async () =>
            Response.json(
              op
                ? reduced(op, await store.g.rows(line))
                : await store.g.read(line),
              { headers },
            ),
          { admission: 'page', signal: request.signal },
        )
      } catch (error) {
        if (stopped(error)) throw error
        return no(
          refusing(error, { request: 'operator graph' }),
          error instanceof Error ? error.message : String(error),
        )
      }
    }
    // What a published skill's rounds measured, for its public page
    // (skill-page.ts): the kernel's to ask, by no person.
    if (url.pathname == '/skill/results') {
      if (request.headers.get('x-yak-kernel') != '1') return no(403, NOBODY)
      let space = request.headers.get(SPACE)
      if (!space) return no(403, NOBODY)
      let { roundsMeasured } = await import('@yaks/trial/round')
      let { store } = await this.#stored()
      let { skill } = await request.json() as { skill?: unknown }
      return Response.json(
        await roundsMeasured(store.g, String(skill ?? ''), space),
      )
    }
    if (url.pathname.startsWith('/result/')) {
      if (
        request.headers.get('x-yak-kernel') != '1' ||
        !request.headers.get(SPACE)
      ) return no(403, NOBODY)
      let args = await request.json() as Record<string, unknown>
      if (typeof args.reader != 'string' || !args.reader) {
        return no(403, NOBODY)
      }
      let { resultRequest } = await import('./result-host.ts')
      try {
        return await resultRequest(
          (await this.#stored()).store.g,
          url.pathname.slice('/result/'.length),
          args,
          args.reader,
        ) ?? no(404, 'no result route')
      } catch (error) {
        if (stopped(error)) throw error
        return no(
          refusing(error, { request: 'result' }),
          error instanceof Error ? error.message : String(error),
        )
      }
    }
    // The Operator's store as its page reads it, through @yaks/api
    // (operator-api.ts), asked as a person in the space, as `#operate` reads
    // them.
    if (url.pathname.startsWith('/operator/') || API.test(url.pathname)) {
      try {
        // The space this object is, as each request to its Operator names it,
        // kept by its store: what the store owes before anyone talks with its
        // Operator is paid for from it (operator-root.ts `spacedAt`).
        let named = request.headers.get(SPACE)
        if (named) {
          let { spacedAt } = await import('@yaks/operator/operator-root')
          spacedAt((await this.#stored()).store, named)
        }
        // A reply to the Operator's letter is the kernel's to bring (inbox.ts),
        // and is asked by no person; so are the words of anyone who holds no
        // writer's seat to ask with (`/operator/guest`, operator-host.ts
        // `operatorReply`).
        if (
          url.pathname == '/operator/machines' ||
          url.pathname == '/operator/signup' ||
          url.pathname == '/operator/guest' ||
          url.pathname == '/operator/inbound' ||
          url.pathname == '/operator/control' ||
          url.pathname == '/operator/receipt' ||
          url.pathname == '/operator/letter' ||
          url.pathname == '/operator/replied' ||
          url.pathname == '/operator/support' ||
          url.pathname == '/operator/tell' ||
          url.pathname == '/operator/write' ||
          url.pathname == '/operator/ask' ||
          url.pathname == '/operator/app-decision' ||
          url.pathname == '/operator/app-decision/answer' ||
          url.pathname == '/operator/proposal-review' ||
          url.pathname == '/operator/rerun' ||
          url.pathname == '/operator/chat' ||
          url.pathname == '/operator/call' ||
          url.pathname == '/operator/press' ||
          url.pathname == '/operator/handoff' ||
          url.pathname == '/operator/approval' ||
          url.pathname == '/operator/whole'
        ) {
          let space = request.headers.get(SPACE)
          if (request.headers.get('x-yak-kernel') != '1' || !space) {
            return no(403, NOBODY)
          }
          if (url.pathname == '/operator/machines') {
            let { registeredMachines } = await import('@yaks/spawn/machines')
            return Response.json(
              await registeredMachines((await this.#stored()).store.g),
            )
          }
          if (url.pathname == '/operator/handoff') {
            let [{ acceptHandoff, acceptHandoffReport }, { acrossSpaces }] =
              await Promise.all([
                import('@yaks/operator/operator-handoff-door'),
                import('./operator-handoff.ts'),
              ])
            let across = acrossSpaces(this.#env)
            let { store } = await this.#stored()
            let { kind, ...message } = await request.json() as Handoff & {
              kind: string
            }
            if (kind == 'request') {
              let id = await acceptHandoff(across, store, space, message)
              await this.#arming
              return Response.json({ request: id }, { status: 202 })
            }
            if (kind == 'report') {
              await acceptHandoffReport(across, store, space, message)
              await this.#arming
              return Response.json({ ok: true })
            }
            if (kind == 'overview') {
              let { acceptOverview } = await import(
                '@yaks/operator/operator-staff'
              )
              return Response.json(
                await acceptOverview(
                  across,
                  store,
                  space,
                  message as unknown as { person: string; from: string },
                ),
              )
            }
            return no(400, 'Choose a handoff request, report or overview.')
          }
          // What happened in the space, for its Operator to weigh
          // (build-door.ts `tell`, @yaks/operator/operator-event).
          if (url.pathname == '/operator/tell') {
            let { told } = await import('./operator-channels.ts')
            let { store } = await this.#stored()
            await told(
              store,
              this.#env,
              space,
              await request.json(),
              () => this.#work(),
            )
            await this.#arming
            return Response.json({ ok: true })
          }
          // An answer to feedback someone here filed, for their Operator
          // (support-reply.ts).
          if (url.pathname == '/operator/support') {
            let { heard } = await import('./support-reply.ts')
            let { store } = await this.#stored()
            let took = await heard(
              this.#env,
              store,
              await request.json(),
              space,
              () => this.#work(),
            )
            await this.#arming
            return Response.json(took)
          }
          // A letter yaks.app owes a person, written by the space's Operator
          // (mail.ts `owe`).
          if (url.pathname == '/operator/write') {
            let at = await dirPart.directoryOf(this.#env.STORE).at(space)
            if (!at) return no(404, 'that space is gone')
            let { owedRows } = await import('./operator-channels.ts')
            let { store } = await this.#stored()
            let rows = await owedRows(this.#env, at, await request.json())
            await store.g.apply(rows, { trusted: true })
            return Response.json({ letter: rows[1].entity.eid })
          }
          // A call's audio, its ticket sealed and opened by the kernel
          // (operator-calls.ts `streamDoor`): a caller here, or the guest
          // who stands for a voice room, who has no seat to check.
          if (url.pathname == '/operator/call') {
            let at = await dirPart.directoryOf(this.#env.STORE).at(space)
            if (!at) return no(404, 'that space is gone')
            let { answering } = await import('./operator-calls.ts')
            return answering(
              this.#env,
              await this.#work(),
              at,
              JSON.parse(request.headers.get('x-yak-call') ?? '{}'),
              () => this.#arming,
            )
          }
          // A message heard on a chat platform, from a person here or a
          // guest the kernel already told apart (chat.ts `arrived`).
          if (url.pathname == '/operator/chat') {
            let person = request.headers.get('x-yak-person')
            let at = await dirPart.directoryOf(this.#env.STORE).at(space)
            if (!person || !at) return no(404, 'that space is gone')
            let { chatHeard } = await import('./operator-channels.ts')
            let answer = await chatHeard(
              await this.#work(),
              this.#env,
              at,
              person,
              await request.json(),
            )
            await this.#arming
            return answer
          }
          // A button pressed on one of the Operator's messages in a chat
          // room, by the person whose account pressed it, if any, answered
          // for the presser alone (chat.ts `pressedOn`).
          if (url.pathname == '/operator/press') {
            let { pressAnswer } = await import(
              '@yaks/operator/operator-private'
            )
            let operator = await this.#work()
            let answer = await pressAnswer(
              operator.store,
              operator.approve,
              await request.json(),
            )
            await this.#arming
            return Response.json(answer)
          }
          // A link approving one act, opened or pressed, and who is signed
          // in (operator-approvals.ts `approvalDoor`).
          if (url.pathname == '/operator/approval') {
            let { approval, digest, press, decline, who } = await request
              .json() as { approval: string; digest: string } & Press
            let operator = await this.#work()
            let standing = await operator.approve(approval, digest, {
              press,
              decline,
              who,
            })
            await this.#arming
            return Response.json(standing)
          }
          // The whole of a text that went cut to fit (text-whole.ts).
          if (url.pathname == '/operator/whole') {
            let { wholeAsked } = await import('./text-whole.ts')
            let { store } = await this.#stored()
            return await wholeAsked(store.g, request)
          }
          // A conversation a fixed yaks.app bug stopped, taken up again
          // (operator-rerun.ts).
          if (url.pathname == '/operator/rerun') {
            let { rerun } = await import('@yaks/operator/operator-rerun')
            let { store } = await this.#stored()
            let requests = await rerun(store, space, await request.json())
            await this.#arming
            return Response.json({ requests })
          }
          // What a released draft's merge asks its person (draft-merge.ts
          // `ask`).
          if (url.pathname == '/operator/ask') {
            let { asked } = await import('@yaks/release/draft-merge')
            let { store } = await this.#stored()
            await store.g.apply(asked(await request.json()), { trusted: true })
            return Response.json({ ok: true })
          }
          // An app's question for a person's Updates (app-decisions.ts).
          if (url.pathname == '/operator/app-decision') {
            let { askAppDecision } = await import(
              '@yaks/operator/app-decision'
            )
            let { store } = await this.#stored()
            await askAppDecision(store.g, await request.json())
            return Response.json({ ok: true })
          }
          if (url.pathname == '/operator/app-decision/answer') {
            let { keepAppAnswer } = await import('@yaks/operator/app-decision')
            let { store } = await this.#stored()
            await keepAppAnswer(store.g, await request.json())
            return Response.json({ ok: true })
          }
          if (url.pathname == '/operator/receipt') {
            let { operatorReceipt } = await import('./operator-host.ts')
            return await operatorReceipt(
              await this.#stored(),
              await request.json(),
            )
          }
          let { operatorReply } = await import('./operator-host.ts')
          return await operatorReply(
            await this.#stored(),
            this.#env,
            space,
            url.pathname,
            await request.json(),
            () => this.#arming,
            request.headers.get('x-yak-person'),
            () => this.#work(),
          )
        }
        return await this.#operate(request, arrived, cold)
      } catch (e) {
        if (stopped(e)) throw e
        return no(
          refusing(e, { request: 'operator' }),
          e instanceof Error ? e.message : String(e),
        )
      }
    }
    return no(404, 'no route')
  }

  // The directory batches concurrent reads, and a later check sees a seat
  // removed before it was asked.
  #seat(eid: string, person: string, administrative: boolean) {
    return dirPart.directoryOf(this.#env.STORE).seat(
      eid,
      person,
      administrative,
    )
  }

  // The level `person`'s seat in the space `eid` gives them now, an
  // administrator's read as an owner's, as `#operate` reads it: null for none.
  async #level(
    eid: string,
    person: string,
    administrative: boolean,
  ): Promise<Level | null> {
    let access = await this.#seat(eid, person, administrative)
    if (!access.space) return null
    return access.administrative ? 'owner' : access.role ?? null
  }

  // Whether the person a socket was opened for still writes in its space: a
  // socket outlives the seat it was opened with, so each of the Operator's
  // stands by the seat as it is now.
  async #writes(
    held: { person: string; space: string; administrative?: boolean },
  ) {
    return writes(
      await this.#level(held.space, held.person, !!held.administrative),
    )
  }

  async #operate(
    request: Request,
    arrived: number,
    cold: boolean,
  ): Promise<Response> {
    let person = request.headers.get('x-yak-person')
    let spaceId = request.headers.get(SPACE)
    if (!person || !spaceId) return no(401, NOBODY)
    let reading = this.#stored()
    reading.catch(() => {})
    // The space and the person's seat in it, as the kernel read them; read
    // here, in one read, for a caller that read none. Read here for every
    // request, it was a round trip on each chat page, asked only once a new
    // incarnation had made its Operator: a runtime sends a request when the
    // code before it yields (T-149700).
    let access = seatOf(request.headers) ?? await this.#seat(
      spaceId,
      person,
      request.headers.get('x-yak-administrative') == '1',
    )
    let space = access.space
    if (!space) return no(404, 'that space is gone')
    let role = access.administrative ? 'owner' as const : access.role ?? null
    let path = new URL(request.url).pathname
    let { CONTENT_APP, INSPECT, KEPT } = await import('./build-door.ts')
    let contentApp = request.headers.get(CONTENT_APP) ?? undefined
    let inContentPanel = API.test(path) || path == '/operator/receive'
    if (
      contentApp ? !inContentPanel : !writes(role) && !(role == 'viewer' &&
        await (await import('./operator-api.ts')).viewing(request))
    ) {
      return no(403, NOT_A_WRITER)
    }
    let read = await reading
    let awake = Date.now()
    let held = {
      person,
      role,
      space: spaceId,
      administrative: access.administrative,
      called: space.operator,
      contentApp,
      ...askedBy(request.headers, person),
    }
    let conversation = async (args: Record<string, unknown>) => {
      let [{ conversationRead }, { paintWith }] = await Promise.all([
        import('./operator-host.ts'),
        import('@yaks/operator/operator-render'),
      ])
      try {
        // The same read asked again while it runs (the front resends a
        // read slow to answer) shares the one under way (bug b61fedd7).
        let key = JSON.stringify([held, args])
        // It runs to its answer whoever leaves, holding its allowance until
        // then: a read freed when its caller left went on drawing beside the
        // resend that replaced it.
        return await this.#drawing(
          key,
          () =>
            this.#reads(() =>
              conversationRead(
                read,
                held,
                args,
                threadChat(this.#env.OPERATOR_THREAD_SPACES, spaceId),
                paintWith(this.#env.ASSETS),
              ), { admission: 'page' }),
          request.signal,
        )
      } catch (e) {
        if (!(e instanceof QueryPage)) throw e
        return no(
          400,
          'This conversation view is too large to read at once. Reopen it from its newest messages without loading earlier history.',
        )
      }
    }
    // What taking in the words of `turn` cost.
    let took = (turn: string) =>
      recordTurn(this.#env, { turn, space: spaceId }, {
        phase: 'wake store',
        at: arrived,
        ms: awake - arrived,
        name: cold ? 'cold' : 'warm',
      }, {
        phase: 'store intake',
        at: awake,
        ms: Date.now() - awake,
      })
    if (API.test(new URL(request.url).pathname)) {
      let { pageTasks } = await import('@yaks/operator/operator-tasks')
      let asker = {
        person,
        space: spaceId,
        contentApp,
        ...access.administrative && request.headers.get(INSPECT) == '1'
          ? { whole: true }
          : {},
        search: async (q: string) => {
          let { operatorJump } = await import('@yaks/operator/operator-jump')
          return operatorJump(read.store, space, { person, role }, q)
        },
        tasks: pageTasks(read.store, held, () => this.#arming),
        arming: () => this.#arming,
        ...request.headers.get(KEPT) == '1'
          ? {
            kept: true,
            call: async (calling: Calling) => {
              let [{ calledIn }, { chat, settled }] = await Promise.all([
                import('@yaks/operator/operator-called'),
                import('@yaks/operator/operator-conversations'),
              ])
              // A chat's words are worked by the store's own alarm, and its
              // answer read once it ends or the wait does.
              let heard = (stirred: () => void) => {
                this.#heard.add(stirred)
                return () => this.#heard.delete(stirred)
              }
              return calledIn(
                {
                  store: read.store,
                  work: () => this.#work(),
                  chat: (operator, held, args) =>
                    chat(operator, held, space, args, (s) =>
                      settled(operator.store.g, s, { heard })),
                },
                held,
                space,
                calling,
              )
            },
            history: async (asked: HistoryAsked) => {
              let { historyIn } = await import('./operator-host.ts')
              return historyIn(read.store, held, asked)
            },
            repairs: async (ids: string[]) => {
              let { activeRepairs } = await import(
                '@yaks/operator/operator-wait'
              )
              return activeRepairs(read.store.g, spaceId, ids)
            },
            ...access.administrative
              ? {
                inspect: async (asked: Inspecting) => {
                  let { inspectIn } = await import('./operator-host.ts')
                  return inspectIn(read, held, asked)
                },
              }
              : {},
            send: async (sending: Sending) => {
              let { sentIn } = await import('./operator-host.ts')
              let sent = await sentIn(
                read.store,
                held,
                space,
                sending,
                () =>
                  this.#arming,
                threadChat(this.#env.OPERATOR_THREAD_SPACES, spaceId),
              )
              if (sent?.fresh) {
                took(sent.request)
              }
              return sent
            },
            said: async (said: Omit<Said, 'person'>) => {
              let { keepSaid, saidFrom } = await import(
                '@yaks/connector/person-said'
              )
              return keepSaid(read.store.g, saidFrom(person, said))
            },
            join: async (joining: Joining) => {
              if (joining.act == 'handover') {
                let { handOver } = await import('./operator-channels.ts')
                await handOver(read.store, spaceId, joining.from, person)
                return {}
              }
              let operator = await this.#work()
              let [{ linkedTo }, { giving }] = await Promise.all([
                import('@yaks/operator/operator-escalate'),
                import('./operator-channels.ts'),
              ])
              await linkedTo(operator.store, space, joining.from, {
                person,
                role,
                name: joining.name || 'the person',
              }, giving(operator, this.#env))
              return {}
            },
          }
          : {},
        // Pressed on an approval's card in the person's conversation
        // (operator-approvals.ts `approvalCard`): theirs alone.
        press: async ({ approval, digest, act }: Pressing) =>
          (await this.#work()).approve(approval, digest, {
            press: act == 'approve',
            decline: act == 'decline',
            who: person,
            own: true,
          }),
        // Its contact card's form (@yaks/operator/operator-contact-card).
        confirm: async ({ contact, number, agreed, code }: Confirming) =>
          (await this.#work()).confirmContact(
            held,
            contact,
            number,
            agreed,
            code,
          ),
        update: async (acting: Acting) => {
          let updates = await import('./operator-updates.ts')
          return updates.acting(read.store, held, acting)
        },
        conversation: async ({ space: _, page, ...asked }: Reading) => {
          let at = managePath('operator', space.slug)
          // Anybody's only as the kernel asks, which audits it
          // (build-door.ts `storeReading`).
          if (page) {
            let everyone = asked.everyone && request.headers.get(KEPT) == '1'
            return conversation({
              ...asked,
              everyone,
              at,
              ...asked.updates ? { updateCounts: true } : {},
            })
          }
          let { from, before, line, chat, app, open } = asked
          let { mentionsOf } = await import('./operator-lists.ts')
          let mentions = await mentionsOf(this.#env, person, spaceId)
          return conversation({
            open,
            from,
            before,
            line,
            chat,
            app,
            at,
            ...line ? {} : { data: true },
            ...mentions ? { mentions } : {},
          })
        },
      }
      return await read.door.answer(
        request,
        asker,
        access.administrative,
        contentApp ? 'editor' : role,
      )
    }
    if (new URL(request.url).pathname == '/operator/settings') {
      let { bases, setting } = await import('./operator-persona.ts')
      let { set } = await request.json() as { set?: Settings }
      let dir = directory({
        fetch: (req: Request) => dirPart.fetch(req, this.#env),
      })
      return Response.json(
        await setting(
          read.store.g,
          bases(this.#env),
          space,
          person,
          set,
          (entities) => dir.apply({ entities }),
        ),
      )
    }
    if (new URL(request.url).pathname == '/operator/voice') {
      if (request.headers.get('upgrade')?.toLowerCase() != 'websocket') {
        return no(426, 'Voice calls use a WebSocket.')
      }
      let { browserCall } = await import('./operator-calls.ts')
      return browserCall(
        this.#env,
        await this.#work(),
        space,
        person,
        request,
        () => this.#arming,
      )
    }
    if (new URL(request.url).pathname == '/operator/carried') {
      let { carrying } = await import('./operator-carried.ts')
      return carrying(
        this.#env,
        await this.#work(),
        space,
        JSON.parse(request.headers.get('x-yak-call') ?? '{}'),
        () => this.#arming,
      )
    }
    let args = await request.json() as Record<string, unknown>
    let { operatorRequest } = await import('./operator-host.ts')
    let operate = () =>
      operatorRequest(
        read,
        held,
        path,
        args,
        () => this.#arming,
        threadChat(this.#env.OPERATOR_THREAD_SPACES, spaceId),
      )
    let response = await operate()
    if (response) {
      if (path == '/operator/receive' && response.status == 202) {
        let id = (args.options as { id?: string } | undefined)?.id
        if (id) took(id)
      }
      return response
    }
    // Its steps run on the pool, as every other Operator session's do: words
    // given while it works land in it.
    let operator = await this.#work()
    if (new URL(request.url).pathname == '/operator/receive') {
      let { heardAt } = await import('./operator-channels.ts')
      return await heardAt(operator, this.#env, held, space, args)
    }
    // A path this code has no door for, as a kernel on other code may ask.
    return no(404, 'no route')
  }

  // The Operator's store, what to call a person, and what the pages watching
  // it are told: all a read needs, made without the Operator, whose code
  // (its model, its tools, its harness) is loaded and made for what it runs
  // (`#work`). A chat page's first visit made both before its answer.
  #stored() {
    return this.#store ??= unstopped(
      () => this.#store = undefined,
      async () => {
        let starting = Date.now()
        let [
          { operatorStore, owing },
          { SLICE },
          { operatorFrames },
          { operatorApi },
          { ownCommits },
          { tasksChanged },
        ] = await elapsed('operator_modules_wait', storeParts)
        let drive = () => {
          if (!store.fx.running().length && Date.now() >= this.#until) {
            this.#until = Date.now() + SLICE
          }
          if (Date.now() >= this.#until) return
          let until = this.#until
          this.#ctx.waitUntil?.(
            this.#work().then(() =>
              store.fx.work(store.g, undefined, {
                until,
                hold: (run) => this.#beside(store, run),
              })
            )
              .catch((e) => caught(e, { request: 'operator effects' })),
          )
        }
        // A running Operator takes new words beside its step. When a cold
        // write starts the Operator, the caller wakes it after receiving the
        // receipt. Keep a durable alarm in case that caller disappears.
        let nudge = () => {
          if (!this.#operator && this.#asked) {
            this.#arming = this.clock.arm(Date.now() + SLICE)
            this.#owed = drive
          } else {
            this.#arming = this.clock.arm(Date.now())
            drive()
          }
        }
        let chat = once(async () =>
          (await import('./chat.ts')).chatters(this.#env, 'operator')
        )
        let store: OperatorStore = await elapsed(
          'operator_open_wait',
          () =>
            operatorStore(
              this.#ctx.storage,
              {
                version: this.#env.CF_VERSION_METADATA?.id,
                report: (e, where) =>
                  caught(e, {
                    request: 'operator effects',
                    handler: where.handler,
                  }),
                nudge,
                keep: (work) => this.#ctx.waitUntil?.(work),
              },
              {
                space: this.ctx.id?.name,
                bells: {
                  ...this.#env.LETTERS ? { letters: this.#env.LETTERS } : {},
                  ...this.#env.SPACE_STEPS &&
                      this.#env.OPERATOR_STEPS_SPACES?.split(',')
                        .some((space) => space.trim() == this.ctx.id?.name)
                    ? { model: this.#env.SPACE_STEPS }
                    : {},
                },
                chatter: async (via) => (await chat())[via],
              },
              operatorVectors(this.#env, {
                space: () => store,
                arm: (at) => this.clock.arm(at),
                hold: (work) => this.#ctx.waitUntil?.(work),
                ready: () => store.vectors?.run(),
              }),
            ),
        )
        // The logos of integrations its lines and approvals name, as the
        // platform keeps them (@yaks/connections/connection-reads `logosOf`).
        store.logos = async (named) => {
          let { ctxOf, logosOf } = await import('./connections.ts')
          return logosOf(ctxOf(this.#env).graph.read, this.#env, named)
        }
        owing(store.fx, () => this.#work())
        // Whose each summary is, named before anyone reads the store: until
        // then a member is shown nothing without an owner
        // (@yaks/operator/operator-summary-move). What the store's windows or
        // a failure leave goes on from its alarm.
        try {
          let { summaryBackfill } = await import(
            '@yaks/operator/operator-summary-move'
          )
          while (!store.waiting?.() && await summaryBackfill(store));
        } catch (e) {
          caught(e, { request: 'operator summaries' })
        }
        // What its sessions work with, in the words any session shares. The
        // attachment pass reads the files old rows list, so it goes first.
        try {
          let [{ sessionBackfill }, { ATTACHMENTS }] = await Promise.all([
            import('@yaks/operator/operator-session-move'),
            import('./attachment-move.ts'),
          ])
          while (
            store.marks?.get(ATTACHMENTS) == 'done' && !store.waiting?.() &&
            await sessionBackfill(store)
          );
        } catch (e) {
          caught(e, { request: 'operator sessions' })
        }
        // How its older words came, as an item says it. The passes that read
        // the files an older request lists go first.
        try {
          let [{ requestBackfill }, { ATTACHMENTS }] = await Promise.all([
            import('@yaks/operator/operator-request-move'),
            import('./attachment-move.ts'),
          ])
          while (
            store.marks?.get(ATTACHMENTS) == 'done' && !store.waiting?.() &&
            await requestBackfill(store)
          );
        } catch (e) {
          caught(e, { request: 'operator requests' })
        }
        // A commit here wakes those waiting on this store's commits, and
        // stirs the subscriptions over it, one stir at a time: one under way
        // already looks after the commit.
        let stirring = false
        store.g.use(ownCommits((changes) => {
          let due = tasksChanged(store, changes)
          if (due) this.#ctx.waitUntil?.(this.clock.arm(due))
          for (let stirred of this.#heard) stirred()
          if (stirring) return
          stirring = true
          this.#ctx.waitUntil?.(
            import('@yaks/operator/operator-schedules')
              .then(({ heard }) => heard(store, true))
              .then((at) => at == null ? undefined : this.clock.arm(at))
              .catch((e) => caught(e, { request: 'operator subscriptions' }))
              .finally(() => stirring = false),
          )
        }))
        // What a person is called, as the Operator asks it (operator.ts
        // `named`).
        let named = (person: string) =>
          dirPart.directoryOf(this.#env.STORE).nameAt(person)
        let { spaceOf } = await import('@yaks/operator/operator-root')
        let spaceId = () => this.ctx.id?.name ?? spaceOf(store)
        store.chatApps = async () => {
          let eid = await spaceId()
          let dir = dirPart.directoryOf(this.#env.STORE)
          let space = eid ? await dir.at(eid) : null
          if (!space) return new Map()
          let { appsFor } = await import('./side.ts')
          let apps = await appsFor(dir, space, {
            person: null,
            role: 'editor',
          })
          return new Map(apps.map((app) => [
            app.slug,
            chatApp(this.#env, space.slug, app),
          ]))
        }
        // Its conversations as their pages watch them, drawn with the
        // Operator's name and where a conversation opens.
        let opens = async () => {
          let eid = await spaceId()
          let space = eid
            ? await dirPart.directoryOf(this.#env.STORE).at(eid)
            : null
          return space
            ? {
              called: space.operator,
              slug: space.slug,
              opens: managePath('operator', space.slug),
              threaded: threadChat(this.#env.OPERATOR_THREAD_SPACES, space.eid),
            }
            : {}
        }
        let { paintWith } = await import('@yaks/operator/operator-render')
        this.#frames = operatorFrames(
          store,
          named,
          opens,
          paintWith(this.#env.ASSETS),
        )
        // Its pages' reads and writes through @yaks/api, whose sockets the
        // runtime kept while the object was away are watching again.
        let door = operatorApi(store, this.#ctx, {
          talks: this.#frames.talks,
          settings: async (eid) => {
            let [space, { held, heldBases }, { choicesFor }] = await Promise
              .all([
                dirPart.directoryAt(this.#env).at(eid),
                import('./operator-persona.ts'),
                import('./operator-settings.ts'),
              ])
            if (!space) return
            let { space: worn } = await held(
              store.g.storage,
              heldBases(this.#env),
              space,
            )
            return choicesFor(this.#env, worn)
          },
          clock: this.#env.CLOCK,
          hold: (work) => this.#ctx.waitUntil?.(work),
          arm: this.clock.arm,
          // A page's socket stands by its person's seat in the space as it is
          // now, an administrator's read as an owner's, as `#operate` reads it.
          seat: async (person, administrative, contentApp) => {
            let space = await spaceOf(store)
            if (!space) return null
            if (contentApp) {
              let { contentAccess } = await import('./operator-panel.ts')
              return await contentAccess(this.#env, space, contentApp, person)
                ? 'editor'
                : null
            }
            return this.#level(space, person, administrative)
          },
          report: (e) => caught(e, { request: 'operator socket' }),
        })
        let woke = door.wake()
        if (woke) woke.catch((e) => caught(e, { request: 'operator socket' }))
        // An incarnation takes up what the one before it left: a step a deploy
        // reset under its reply runs again at once, on the wake its first
        // request's caller sends once it has the answer (a page reconnecting,
        // build-door.ts `builderOf`), rather than whenever the person next says
        // something. Worked, not only armed: an alarm the reset cut off can hold
        // the next one back for minutes.
        this.#owed = () => {
          this.#arming = this.clock.arm(Date.now())
          drive()
        }
        hop('operator_boot_wait', Date.now() - starting)
        return {
          store,
          named,
          door,
        }
      },
    )
  }

  // What a step tells this object, and the browsers it asks: the Operator's
  // here, and a worker's over the door.
  #live(store: OperatorStore): Live {
    let frames = this.#frames!
    return {
      browsers: this.#lent,
      tell: (session, caption) => {
        // A step's frame is drawn behind the step, outside the drain's own
        // meter: 3.2M rows were read beside a `steps` phase that read 4,
        // and no line named their reader or session (bug 39d70e26).
        void this.#measured(
          'yak operator socket work',
          `frame ${session}`,
          () =>
            this.timed('frame', async () => {
              await frames.tell(session, caption)
            }),
        ).catch((e) => caught(e, { request: 'operator socket' }))
      },
      hearing: (session, line, text) => {
        void frames.hearing(session, line, text).catch((e) =>
          caught(e, { request: 'operator socket' })
        )
      },
      typing: (session, text, turns) => {
        void frames.typing(session, text, turns, (frame) => {
          for (let turn of turns ?? []) {
            recordTurn(this.#env, {
              turn,
              session,
              space: this.ctx.id?.name,
            }, {
              phase: 'first reply frame',
              key: `reply frame|${session}|${frame.at}`,
              ...frame,
            })
          }
        }).catch((e) => caught(e, { request: 'operator socket' }))
        void import('./operator-calls.ts').then(({ typed }) =>
          typed(store, session, text)
        ).catch((e) => caught(e, { request: 'operator call' }))
      },
      stepped: (session, willCall) =>
        import('./operator-calls.ts').then(({ stepped }) =>
          stepped(store, session, willCall)
        ).catch((e) => caught(e, { request: 'operator call' })),
    }
  }

  async #work() {
    await keyed(this.#env)
    return this.#operator ??= unstopped(
      () => this.#operator = undefined,
      async () => {
        let { store } = await this.#stored()
        let { attachmentTools, handleChannels } = await import(
          './operator-channels.ts'
        )
        let { operating } = await import('./operator-lent.ts')
        let operator = operating(store, this.#env, {
          latencyTrial: this.#env.OPERATOR_LATENCY_TRIAL_SPACES?.split(',')
            .some((space) => space.trim() == this.ctx.id?.name),
          tools: attachmentTools(this.#env),
          timed: (name, work) => this.timed(name, work),
          ...this.#live(store),
        })
        handleChannels(operator, this.#env)
        return operator
      },
    )
  }

  // The incarnation's owed work, started once, where nobody waits on an
  // answer: the runtime sends one on in turns of the object's event loop, and
  // the Operator's start-up run as the answer was read, or on a timer as the
  // handler returned, held a first visit to /manage/checks 81-140 ms
  // (T-149700).
  //
  // The work is claimed before the directory is asked whether the space
  // stands, so a wake beside this one never leaves it to neither. A space in
  // the trash starts nothing: its restore arms the alarm (`/revive`).
  #resume() {
    let owed = this.#owed
    if (!owed) return
    this.#owed = undefined
    let work = this.#standing().then((standing) => {
      if (standing) owed()
    }).catch((e) => caught(e, { request: 'operator resume' }))
    this.#ctx.waitUntil?.(work)
  }

  // Whether the space stands, so its Operator may work: one in the trash
  // starts nothing until it is restored (`/revive`), however its store came to
  // be opened. Nothing where the directory cannot say yet, with an alarm armed
  // to ask again.
  async #standing(): Promise<boolean | undefined> {
    try {
      let eid = this.ctx.id?.name
      if (!eid) {
        // An older alarm can arrive without the object's name.
        let { spaceOf } = await import('@yaks/operator/operator-root')
        eid = await spaceOf((await this.#stored()).store)
      }
      let space = eid ? await dirPart.directoryAt(this.#env).at(eid) : null
      return !!space && !space.trashed
    } catch (error) {
      caught(error, { request: 'operator admission' })
      let wait = stopped(error) ? error.retry.after : RETRY
      await this.clock.arm(Date.now() + wait)
    }
  }

  override async alarm(): Promise<void> {
    if (this.ceiling.stopped(true)) return await super.alarm()
    let revivals = this.#revivals
    let standing = await this.#standing()
    if (standing == null) return
    if (standing) return await super.alarm()
    // Leave a restore's alarm in place if it overtook the directory read.
    if (revivals == this.#revivals) await this.#ctx.storage.deleteAlarm?.()
  }

  // What the package's object opens: the Operator, and what its alarm works
  // (@yaks/durable-object `clock`). The alarm answers once its slice is
  // under way, held by the object (`waitUntil`): one still open when its
  // object is reset holds back every alarm after it until Cloudflare gives
  // up on it, fourteen minutes for Jeff's (T-145428). A stopped object's
  // alarm comes back when its window ends.
  protected override specify = (): Spec => ({
    open: async () => {
      let operator = await this.#work()
      let { store } = operator
      let waiting = () => Date.now() + (store.waiting?.() ?? 0)
      let backfill = async (more: Promise<boolean>) =>
        await more ? waiting() : null
      return {
        serve: (request) => this.fetch(request),
        works: {
          // The alarm drains owed work in this slice. A wake's extra arm is
          // for the caller that starts work outside an alarm.
          owed: () => {
            this.#owed = undefined
            return null
          },
          // The runs its workers have not come for, rung for again.
          workers: () => store.fx.ring(),
          sockets: async () => (await this.#stored()).door.renew(),
          attachments: async () => {
            let { attachmentBackfill } = await import('./attachment-move.ts')
            return backfill(attachmentBackfill(store, this.#env))
          },
          oracles: async () => {
            let { oracleBackfill } = await import('@yaks/operator/oracle-move')
            return backfill(oracleBackfill(store))
          },
          // The projects the oracle pass hid before it knew a project from
          // an oracle (oracle-move.ts).
          projects: async () => {
            let { projectRepair } = await import('@yaks/operator/oracle-move')
            return backfill(projectRepair(store))
          },
          owners: async () => {
            let { ownerBackfill } = await import(
              '@yaks/operator/operator-owner-move'
            )
            return backfill(ownerBackfill(store))
          },
          items: async () => {
            let { itemBackfill } = await import(
              '@yaks/operator/operator-item-move'
            )
            return backfill(
              itemBackfill(
                store,
                (email) => dirPart.directoryOf(this.#env.STORE).personAt(email),
              ),
            )
          },
          tasks: async () => {
            let [{ reviewTasks }, { giving }] = await Promise.all([
              import('@yaks/operator/operator-tasks'),
              import('./operator-channels.ts'),
            ])
            return reviewTasks(
              store,
              (eid) => dirPart.directoryOf(this.#env.STORE).asked({ eid }),
              giving(operator, this.#env),
            )
          },
          // Each person's share of what the Operator spent before spends
          // named a person (operator-spend-move.ts).
          spentPeople: async () => {
            let { spendBackfill } = await import(
              '@yaks/operator/operator-spend-move'
            )
            let { meta } = await import('./speaks.ts')
            return backfill(spendBackfill(store, meta(this.#env)))
          },
          memoryOwners: async () => {
            let { memoryOwnerBackfill } = await import(
              '@yaks/operator/operator-memory'
            )
            return backfill(memoryOwnerBackfill(store))
          },
          // The words outside agents said through the connector, as their
          // own rather than the person's (operator-speaker-move.ts).
          speakers: async () => {
            let { speakerBackfill } = await import(
              '@yaks/operator/operator-speaker-move'
            )
            return backfill(speakerBackfill(store))
          },
          scheduledInputs: async () => {
            let { scheduleBackfill } = await import(
              '@yaks/operator/operator-schedule-move'
            )
            return backfill(scheduleBackfill(store))
          },
          // How each line's words came, in @yaks/session's `channel`
          // (channel-move.ts).
          channels: async () => {
            let { channelBackfill } = await import(
              '@yaks/operator/channel-move'
            )
            return backfill(channelBackfill(store))
          },
          // Whose each conversation's summaries are
          // (operator-summary-move.ts).
          summaries: async () => {
            let { summaryBackfill } = await import(
              '@yaks/operator/operator-summary-move'
            )
            return backfill(summaryBackfill(store))
          },
          // The task of each chat that closed before closing settled it
          // (operator-chat-move.ts).
          closedChats: async () => {
            let { closedBackfill } = await import(
              '@yaks/operator/operator-chat-move'
            )
            return backfill(closedBackfill(store))
          },
          // What its sessions work with, in the words any session shares
          // (operator-session-move.ts), after the attachment pass.
          sessions: async () => {
            let [{ sessionBackfill, SESSIONS }, { ATTACHMENTS }] = await Promise
              .all([
                import('@yaks/operator/operator-session-move'),
                import('./attachment-move.ts'),
              ])
            if (store.marks?.get(SESSIONS) == 'done') return null
            if (store.marks?.get(ATTACHMENTS) != 'done') return waiting()
            return backfill(sessionBackfill(store))
          },
          // How its older words came, as an item says it
          // (operator-request-move.ts), after the passes that read the files
          // an older request lists.
          requests: async () => {
            let [{ requestBackfill, REQUESTS }, { ATTACHMENTS }] = await Promise
              .all([
                import('@yaks/operator/operator-request-move'),
                import('./attachment-move.ts'),
              ])
            if (store.marks?.get(REQUESTS) == 'done') return null
            if (store.marks?.get(ATTACHMENTS) != 'done') return waiting()
            return backfill(requestBackfill(store))
          },
          // What a conversation raised, in @yaks/session's `escalation`
          // (operator-escalation-move.ts).
          escalations: async () => {
            let { escalationBackfill } = await import(
              '@yaks/operator/operator-escalation-move'
            )
            return backfill(escalationBackfill(store))
          },
          words: async () => {
            let { wordsBackfill } = await import(
              '@yaks/operator/operator-words'
            )
            let { CHANNELED } = await import('@yaks/operator/channel-move')
            if (!store.marks?.get(CHANNELED)) return waiting()
            let backup = () =>
              (this.#ctx.storage as Bookmarked).getCurrentBookmark!()
            let place: Promise<Space | null> | undefined
            let space = () =>
              place ??= import('@yaks/operator/operator-root')
                .then(({ spaceOf }) => spaceOf(store))
                .then((eid) =>
                  eid ? dirPart.directoryOf(this.#env.STORE).at(eid) : null
                )
            let { attached } = await import('./attachments.ts')
            return backfill(wordsBackfill(store, backup, async (sha) => {
              let at = await space()
              let bytes = at && await attached(this.#env, at, sha)
              return bytes ? new TextDecoder().decode(bytes) : undefined
            }))
          },
          numbers: async () => {
            let { numberBackfill } = await import(
              '@yaks/operator/operator-number-move'
            )
            let { NUMBERS, operatorVocab } = await import('./operator-store.ts')
            return backfill(numberBackfill(store, operatorVocab, NUMBERS))
          },
          // Each wake set before a steered turn's wakes kept its mark,
          // judged by the turn that set it, before `drain` fires any
          // (operator-heard-wake-move.ts).
          heardWakes: async () => {
            let { heardWakes } = await import(
              '@yaks/operator/operator-heard-wake-move'
            )
            let { ESCALATING } = await import('./operator-approvals.ts')
            let judged = await heardWakes(store, Object.keys(ESCALATING))
            if (judged) {
              let { spaceOf } = await import('@yaks/operator/operator-root')
              console.info('yak operator heard wakes', {
                space: await spaceOf(store),
                ...judged,
              })
            }
            return null
          },
          // Subscriptions kept before they were live, given up their
          // cadence and read once, so each app they read tells them of its
          // commits from then on (operator-schedules.ts).
          subscriptions: async () => {
            let { uncadenced } = await import(
              '@yaks/operator/operator-schedules'
            )
            return backfill(uncadenced(store))
          },
          // Each ask's instructions kept once per text
          // (operator-told-move.ts).
          instructions: async () => {
            let { toldBackfill } = await import(
              '@yaks/operator/operator-told-move'
            )
            return backfill(toldBackfill(store))
          },
          // Recall and decision notes kept before they were turn notes,
          // made turn notes (@yaks/operator/operator-notes).
          notes: async () => {
            let { noteBackfill } = await import(
              '@yaks/operator/operator-notes'
            )
            return backfill(noteBackfill(store))
          },
          // A call's notes kept only as an Update's words, each moved into a
          // doc of its own that the Update points to
          // (@yaks/operator/operator-docs).
          made: async () => {
            let { madeBackfill } = await import('@yaks/operator/operator-docs')
            let { rootAt } = await import('@yaks/operator/operator-root')
            return backfill(
              madeBackfill(
                store,
                (space, person) => rootAt(store, space, person),
              ),
            )
          },
          // The vectors its recall ranks by meaning, drained behind the
          // object's own work (@yaks/embedding `sleeper`).
          vectors: () => {
            store.vectors?.run()
            return store.vectors?.retry() ?? null
          },
          drain: async (until) => {
            let { drain } = await import('./operator-store.ts')
            // The rows each phase read, summed by name over the drain: a
            // drain whose own rows were 394k logged no phase past HEAVY (bug
            // 39d70e26), so many light passes (a child's report each) add up
            // somewhere this names.
            let phases: Record<string, { n: number; read: number }> = {}
            try {
              return await drain(
                store,
                this.#until = until,
                operator.watching,
                (phase, run) =>
                  this.#measured(
                    'yak operator drain phase',
                    phase,
                    () => this.timed(`drain ${phase}`, async () => await run()),
                    (read) => {
                      let at = phases[phase] ??= { n: 0, read: 0 }
                      at.n++
                      at.read += read
                    },
                  ),
                (run) => this.#beside(store, run),
              )
            } finally {
              let read = Object.values(phases).reduce((n, p) => n + p.read, 0)
              if (read >= HEAVY) {
                console.info('yak operator drain phases', { read, phases })
              }
            }
          },
        },
      }
    },
    report: (e, entry) => caught(e, { request: `operator ${entry}` }),
    alarm: {
      keep: this.#ctx.waitUntil && ((work) => this.#ctx.waitUntil!(work)),
      // A person's tool call waited seconds behind the alarm's works run
      // back to back (bug c02ee7b4), so the Operator yields between them.
      pause: tick,
      // Which work held the object (bug c02ee7b4): by what it awaited, and
      // by the rows it read. The clock moves only on I/O, so a work that only
      // computed over the object's own SQLite measures 0 ms here, and its
      // rows are what name it.
      around: (name, run) =>
        this.#measured('yak operator alarm work', name, run),
    },
  })

  // A run left going beside the object's other work. Once it ends, what it left
  // ready starts within the slice, and the alarm takes up the rest: what waits
  // past it, and once none is going, what a finished step leaves to tell.
  #beside(store: OperatorStore, run: Promise<unknown>) {
    let { g, fx } = store
    let work = (async () => {
      await run
      let until = this.#until
      if (Date.now() < until) {
        await fx.work(g, undefined, {
          until,
          hold: (run) => this.#beside(store, run),
        })
      }
      let now = Date.now()
      let next = fx.running().length ? await fx.next(g, now) : now
      if (next != null) await this.clock.arm(next)
    })().catch(async (e) => {
      caught(e, { request: 'operator effects' })
      await this.clock.arm(Date.now() + RETRY)
    }).catch((e) => caught(e, { request: 'operator effects' }))
    this.#ctx.waitUntil?.(work)
  }

  // `run`, logged as `said` with `name` when it held the object half a second
  // or read HEAVY rows: the alarm's works, and each frame a page's socket
  // sends. A frame that computed 1.4 s before the jeff Builder's isolate was
  // reset named nothing (bug 39d70e26), so its rows name it here. `read` is
  // what its own statements read; `object` is what every statement on the
  // object read meanwhile. Before, `read` was the object's, and a drain
  // waiting on one tool call of a turn was logged with 758k rows that other
  // requests and frames had read.
  async #measured<T>(
    said: string,
    name: string,
    run: () => T | Promise<T>,
    tally?: (read: number) => void,
  ): Promise<T> {
    let start = Date.now(), before = this.#read()
    let own = meter(true)
    try {
      return await this.ceiling.metered(() => run(), own)
    } finally {
      tally?.(own.read)
      let ms = Date.now() - start, object = this.#read() - before
      if (ms >= 500 || own.read >= HEAVY || object >= HEAVY) {
        // What read its rows, by shape: a cold Operator's first socket
        // frames each read about 0.5M rows and named none (bug 39d70e26).
        let statements = own.read >= HEAVY ? heaviest(own) : []
        console.info(said, {
          name,
          ms,
          read: own.read,
          bytes: own.bytes,
          object,
          ...statements.length ? { statements } : {},
        })
      }
    }
  }

  // The rows the object's statements read so far. A window's count turned
  // back to zero when the window did, and a frame across the turn logged
  // `object` -33,885,881 (bug 39d70e26).
  #read(): number {
    return this.ceiling.counted().read
  }

  // Where `person` is on this Operator, across their tabs watching a
  // conversation of theirs here (all but `closing`), each a socket of its
  // store that said its tab, kept as their whereabouts (whereabouts.ts).
  async #present(person: string, closing?: Wire) {
    let tabs = this.#ctx.getWebSockets().filter((ws) => ws != closing)
      .flatMap((ws) => {
        let held = ws.deserializeAttachment() as Paged | null
        return paged(held) && held!.tab && held!.read?.person == person
          ? [held!.tab]
          : []
      })
    let { store } = await this.#stored()
    let { spaceOf } = await import('@yaks/operator/operator-root')
    let place = this.ctx.id?.name ?? await spaceOf(store)
    if (!place) return
    let { present } = await import('./whereabouts.ts')
    await present(this.#env, {
      person,
      channel: 'operator',
      place,
      state: tabsState(tabs),
    })
  }

  // The person at a page's socket lends their browser through it: the
  // Operator's calls to it go down that socket.
  async #lends(ws: Wire, held: Paged, offer: Pick<Lent, 'screen'>) {
    let { person, administrative } = held.read ?? {}
    if (!person || held.lends) return
    let space = this.ctx.id?.name
    if (!space) {
      let { spaceOf } = await import('@yaks/operator/operator-root')
      space = await spaceOf((await this.#stored()).store)
    }
    if (!space) return
    // Read again: the store may have kept a subscription on it meanwhile.
    ws.serializeAttachment({
      ...ws.deserializeAttachment() as Paged,
      lends: {
        person,
        space,
        ...offer,
        ...administrative ? { administrative } : {},
      },
    })
    this.#lent.lent(ws)
  }

  /** A frame from a page reading the Operator's store. A page saying where
   * its tab is (`{tab}`) says where its person is; one saying it lends their
   * browser (@yaks/extension/wire `LENDS`) is sent the Operator's browser
   * calls, and answers them. */
  override webSocketMessage(ws: Wire, data: string | ArrayBuffer): void {
    void this.timed('socket', () => {
      this.#message(ws, data)
      return Promise.resolve()
    }).catch((e) => caught(e, { request: 'operator socket' }))
  }

  #message(ws: Wire, data: string | ArrayBuffer): void {
    let held = ws.deserializeAttachment() as Paged | null
    // A page reading the Operator's store through @yaks/api.
    if (paged(held)) {
      let offer = offered(data)
      if (offer) {
        return void this.#lends(ws, held!, offer).catch((e) =>
          caught(e, { request: 'operator browser' })
        )
      }
      if (this.#lent.heard(ws, data)) return
      let said = tabOf(data)
      let person = (held as Paged).read?.person
      if (said && person) {
        let { tab, warm } = said
        if (!warm) ws.serializeAttachment({ ...held, tab })
        if (tab.visible && tab.focused && (!warm || !this.#operator)) {
          // Measured as the object's other frames are: a tab's say that
          // computed 1.4 s of CPU just before the jeff Builder's isolate was
          // reset logged no line (bug 39d70e26), since only the API's frames
          // were measured.
          this.#ctx.waitUntil?.(
            this.#measured(
              'yak operator socket work',
              'warm',
              // Timed too, so a kill names it (`running`): two such says were
              // computing as an isolate was reset, and its report named
              // neither (bug 39d70e26).
              () =>
                this.timed(
                  'warm',
                  async () => await (await this.#work()).warm(person),
                ),
            ).catch((e) => caught(e, { request: 'operator warm' })),
          )
        }
        if (warm) return
        return void this.#measured(
          'yak operator socket work',
          'whereabouts',
          () => this.timed('whereabouts', () => this.#present(person)),
        ).catch((e) => caught(e, { request: 'operator whereabouts' }))
      }
      return void this.#stored().then(({ door }) =>
        door.message(
          ws,
          data,
          // Timed as the object's own frames are, so a kill names it
          // (@yaks/durable-object `running`).
          (kind, work) =>
            this.#measured(
              'yak operator socket work',
              `ws ${kind}`,
              () => this.timed(`ws ${kind}`, async () => await work()),
            ),
        )
      )
        .catch((e) => caught(e, { request: 'operator socket' }))
    }
  }

  /** A socket closed. The calls asked of a browser lent through it fail at
   * once, rather than waiting out their time. */
  override webSocketClose(ws: Wire): void {
    let held = ws.deserializeAttachment() as Paged | null
    if (paged(held)) {
      let { tab, read, lends } = held as Paged
      if (lends) this.#lent.gone(ws)
      if (tab && read?.person) {
        void this.#present(read.person, ws).catch((e) =>
          caught(e, { request: 'operator whereabouts' })
        )
      }
      return void this.#stored().then(({ door }) => door.close(ws))
        .catch((e) => caught(e, { request: 'operator socket' }))
    }
  }
}

// What `make` makes, held by the caller, unless the object was stopped
// (@yaks/durable-object `Stopped`) making it: then `forget` drops it, so the
// first call after the window makes it again. Any other failure stands.
let unstopped = <T>(forget: () => void, make: () => Promise<T>): Promise<T> => {
  let made = make()
  made.catch((e) => stopped(e) && forget())
  return made
}

// The doors of the Operator's store's @yaks/api (operator-api.ts), outside
// `/operator/`: an object on code from before them reads none of them as an
// Operator request it would run.
let API = /^\/api\/(apply|query|vocab|ws|waiting\/ws)$/

// What the work under way when its space was deleted fails with: a reset's
// words (@yaks/durable-object `moved`), so the instance reports none of it
// and a caller sends it again, as for any other reset.
let WIPED = 'Durable Object reset because its space was deleted'

let no = (status: number, message: string) =>
  Response.json({ error: 'Refused', message }, { status })

// The runtime's socket factory, declared structurally so this file needs no
// Cloudflare dependency to compile (the same declaration @yaks/durable-object
// makes for the same reason).
declare let WebSocketPair: { new (): { 0: unknown; 1: Wire } }
