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
// (@yaks/operator/operator-runtime), with the pages watching it on WebSockets. The class keeps
// its first name, Builder, which the Worker's binding and every object
// already made are known by.
import { chatApp, threadChat } from '@yaks/operator/operator-replies'
import type { Live } from '@yaks/operator/operator-live-door'
import type { OperatorStore } from '@yaks/operator/operator-store'
import type { Lent as Upkeep } from '@yaks/operator/operator-upkeep'
import {
  CLAIM,
  workerAsked,
  workerDoor,
} from '@yaks/operator/operator-worker-door'
import {
  type Hibernation,
  queryMemory,
  sharedReads,
  type Wire,
} from '@yaks/durable-object'
import { type DurableStorage, freely } from '@yaks/durable-object/sql'
import { type Alarms, RETRY, tick } from '@yaks/durable-object/alarm'
import { heaviest, meter } from '@yaks/durable-object/ceiling'
import { Durable, type Spec } from '@yaks/durable-object/object'
import { once } from '@yaks/fp'
import { type Level, writes } from '@yaks/member'
import {
  alarmTelling,
  CHECK_ALARM,
  tellAlarm,
} from '@yaks/directory/store-alarm'
import { checkOperatorAlarm } from '@yaks/operator/operator-alarm'
import { childrenOf } from './machine.ts'
import { onceRead, restart, type Restartable } from '@yaks/directory/running'
import * as dirPart from './directory.ts'
import type { Env } from './env.ts'
import { caught, refusing, stopped } from '@yaks/workerd/defects'
import { constrained } from '@yaks/api/log'
import { refuse } from '@yaks/api/refuse'
import {
  apart,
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
import { askedBy, OWED, paged, READY, SEATED, SPACE } from './build-door.ts'
import { everyoneAsked, marked } from '@yaks/operator/operator-kernel-marks'
import { keyed, keysOn } from './platform-keys.ts'

import { admitted, kernelOnly, tooLarge } from '@yaks/operator/operator-seat'
import {
  alarmed,
  type Incarnation,
  incarnation,
  standing,
} from '@yaks/operator/operator-incarnation'
import { emptied, wipedAnswer } from '@yaks/operator/operator-reset'
import { tabStarts } from '@yaks/operator/operator-named'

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
    import('@yaks/operator/operator-owing'),
    import('@yaks/durable-object/alarm'),
    import('./operator-host.ts'),
    import('@yaks/operator/operator-api'),
    import('@yaks/operator/operator-watches'),
    import('@yaks/operator/operator-tasks'),
    import('@yaks/operator/operator-upkeep'),
  ])

// The rows an alarm work reads that are logged however briefly it ran: what
// holds the object for most of a second over its own SQLite.
let HEAVY = 100_000

type Came = { arrived: number; cold: boolean; awake: number }

export class Builder extends Durable {
  #ctx: State
  #env: Env
  #operator?: Promise<import('./operator-lent.ts').Operator>
  // What a read of the Operator needs, made without it (`#stored`), and its
  // store's @yaks/api door (operator-api.ts).
  #store?: Promise<
    Pick<import('./operator-lent.ts').Operator, 'store' | 'named'> & {
      door: ReturnType<typeof import('@yaks/operator/operator-api').operatorApi>
    }
  >
  // What the pages watching the Operator are told, once it is at work.
  #frames?: ReturnType<typeof import('./operator-host.ts').operatorFrames>
  #arming?: Promise<void>
  // When each request its store's routes answer came, for what it cost.
  #came = new WeakMap<Request, Came>()
  // Those waiting in this object on its store's commits, each told as one
  // lands (@yaks/operator/operator-conversations `settled`).
  #heard = new Set<() => void>()
  #revivals = 0
  // When the Operator's work stops starting runs. While a run is going, a
  // write starts more only within this slice, so a chain of runs doesn't go on
  // inside one event; the alarm it arms opens the next.
  #until = 0
  // What this incarnation takes up from the one before it (`#stored`), and
  // the answers it is giving meanwhile.
  #life: Incarnation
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
    this.#life = incarnation({
      stands: () => this.#standing(),
      hold: (work) => this.#ctx.waitUntil?.(work),
      report: (e, during) => caught(e, { request: `operator ${during}` }),
    })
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
    this.#life.forget()
    await emptied(ctx.storage)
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
    let shut = kernelOnly(request, [COPY, GRAPH])
    if (shut) return shut
    // A warm start has no answer to protect from the Operator's work.
    if (url.pathname == WARM) {
      let [{ operatorPlan }] = await storeParts()
      await operatorPlan()
      return new Response(null, { status: 204 })
    }
    let tally: Tally = new Map()
    let leave = this.#life.enter(url.pathname == WAKE)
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
        leave()
        throw e
      }
      answer = refuse(e)
    }
    let headers = new Headers(answer.headers)
    for (let [name, value] of Object.entries(reported(tally))) {
      headers.set(name, value)
    }
    if (this.#life.owes()) headers.set(OWED, '1')
    // Under way until its caller has read it (`onceRead`).
    return onceRead(headed(answer, headers), leave)
  }

  async #answer(
    request: Request,
    url: URL,
    arrived: number,
    cold: boolean,
  ): Promise<Response> {
    if (url.pathname == READY && request.method == 'POST') {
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
      workerAsked(request)
    ) {
      try {
        if (url.pathname == CLAIM && !await this.#standing()) {
          return Response.json([])
        }
        let { store } = await this.#stored()
        if (url.pathname != '/apply') {
          return await workerDoor(store, request, this.#live(store)) ??
            no(404, 'no route')
        }
        // What a write owes before anyone talks with the Operator is paid for
        // from the space it names (operator-root.ts `spacedAt`), and its alarm
        // is kept before it is answered.
        let named = request.headers.get(SPACE)
        if (named) {
          let { spacedAt } = await import('@yaks/operator/operator-root')
          spacedAt(store, named)
        }
        let applied = await workerDoor(store, request)
        await this.#arming
        return applied ?? no(404, 'no route')
      } catch (error) {
        if (stopped(error)) throw error
        return refuse(error, request)
      }
    }
    if (url.pathname == CHECK_ALARM && request.method == 'POST') {
      return checkOperatorAlarm(request, {
        storage: this.ctx.storage,
        ringing: () => this.ringing,
        stands: () => this.#standing(),
        open: async () => (await this.#stored()).store,
        clock: this.clock,
        rings: this.#rings,
        expected: () => this.ctx.storage.kv?.get('alarm-expected') === true,
        report: (error) =>
          caught(error, {
            request: 'lost alarm',
            space: this.ctx.id?.name,
          }),
      })
    }
    if (url.pathname == WAKE) {
      // A stopped object answers its wake with how long to wait, as any read
      // there would (stopped_test.ts), before the 204 claims the work.
      let stop = this.ceiling.refusal(false)
      if (stop) throw stop
      // The store opens behind the answer, so a slow backfill or directory
      // read holds no 204 (T-11101).
      return this.#life.wake(() => this.#stored())
    }
    // An app a subscription watches committed (graph.ts `#herald`): each
    // subscription over the space looks again a beat later. Nobody watching
    // the space is said with 410, so the app stops telling.
    if (url.pathname == HEARD && request.method == 'POST') {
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
      let { store, door } = await this.#stored()
      let { heard } = await import('@yaks/operator/operator-schedules')
      let [at] = await Promise.all([heard(store, false), door.reseat()])
      if (at != null) await this.clock.arm(at)
      return new Response(null, { status: 204 })
    }
    if (url.pathname == '/revive') {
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
      return wipedAnswer(this.#ctx, () => this.wipe())
    }
    // Where the Operator's storage is, and putting it back there
    // (bookmarks.ts, recover.ts): store_restore with `operator`. The kernel's
    // alone, as an app store's is.
    if (url.pathname == '/restore') {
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
      restart(this.#ctx, RESTORING)
      return Response.json({ ok: true })
    }
    if (url.pathname == COPY) {
      // The platform's admin's, through the kernel (sweep.ts): a read of the
      // file as it stands, made by no Operator, counted and never stopped.
      return copying(freely(this.#ctx.storage), await request.json())
    }
    // The platform's admin reading or writing the Operator's store, through
    // the kernel (sweep.ts `graphing`): a query, or bundles applied as the
    // admin, through the store's own rules, journal and trash.
    // The answer names the version this object runs, which can be older than
    // the one deployed.
    if (url.pathname == GRAPH) {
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
        // A constraint the admin's bundles broke is theirs to mend, as at
        // `/apply` (@yaks/api/log `constrained`).
        return no(
          refusing(constrained(error), { request: 'operator graph' }),
          error instanceof Error ? error.message : String(error),
        )
      }
    }
    // What the store's plugins answer its kernel by routes of their own
    // (@yaks/operator/routes says who is asking).
    if (/^\/(result|operator)\//.test(url.pathname)) {
      let { store } = await this.#stored()
      // The space this object is, as its kernel names it, kept by its store:
      // what the store owes before anyone talks with its Operator is paid for
      // from it (operator-root.ts `spacedAt`).
      let named = request.headers.get(SPACE)
      if (named) {
        let { spacedAt } = await import('@yaks/operator/operator-root')
        spacedAt(store, named)
      }
      this.#came.set(request, { arrived, cold, awake: Date.now() })
      return await store.handler!(request)
    }
    // The Operator's store as its page reads it, through @yaks/api
    // (operator-api.ts), asked as a person in the space, as `#operate` reads
    // them.
    if (API.test(url.pathname)) {
      try {
        let named = request.headers.get(SPACE)
        if (named) {
          let { spacedAt } = await import('@yaks/operator/operator-root')
          spacedAt((await this.#stored()).store, named)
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
    return administrative ? 'owner' : access.role ?? null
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
    // Read here for every request, the seat was a round trip on each chat
    // page, asked only once a new incarnation had made its Operator: a
    // runtime sends a request when the code before it yields (T-149700).
    let asked = await admitted(request, {
      open: () => this.#stored(),
      seat: (space, person, administrative) =>
        this.#seat(space, person, administrative),
      viewing: async (request) =>
        await (await import('@yaks/operator/operator-api')).viewing(request),
      panel: true,
    })
    if (asked.refused) return asked.refused
    let { person, spaceId, space, role, administrative, contentApp } = asked
    let read = asked.opened
    let awake = Date.now()
    let held = {
      person,
      role,
      space: spaceId,
      administrative,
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
        return tooLarge(e)
      }
    }
    let { pageTasks } = await import('@yaks/operator/operator-tasks')
    let asker = {
      person,
      space: spaceId,
      contentApp,
      search: async (q: string) => {
        let { operatorJump } = await import('@yaks/operator/operator-jump')
        return operatorJump(read.store, space, { person, role }, q)
      },
      tasks: pageTasks(read.store, held, () => this.#arming),
      arming: () => this.#arming,
      ...marked(request.headers, !!administrative, {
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
                chat(
                  operator,
                  held,
                  space,
                  args,
                  (s) => settled(operator.store.g, s, { heard }),
                ),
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
        send: async (sending: Sending) => {
          let { sentIn } = await import('./operator-host.ts')
          let sent = await sentIn(
            read.store,
            held,
            space,
            sending,
            () => this.#arming,
            threadChat(this.#env.OPERATOR_THREAD_SPACES, spaceId),
          )
          if (sent?.fresh) {
            this.#took(sent.request, spaceId, { arrived, cold, awake })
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
            let { handOver } = await import(
              '@yaks/operator/operator-handover'
            )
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
      }, {
        inspect: async (asked: Inspecting) => {
          let { inspectIn } = await import('./operator-host.ts')
          return inspectIn(read, held, asked)
        },
      }),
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
          let everyone = everyoneAsked(asked.everyone, request.headers)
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
      administrative,
      contentApp ? 'editor' : role,
    )
  }

  // What taking in the words of `turn` cost.
  #took(turn: string, space: string, { arrived, cold, awake }: Came) {
    recordTurn(this.#env, { turn, space }, {
      phase: 'wake store',
      at: arrived,
      ms: awake - arrived,
      name: cold ? 'cold' : 'warm',
    }, {
      phase: 'store intake',
      at: awake,
      ms: Date.now() - awake,
    })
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
          { operatorStore },
          { owing },
          { SLICE },
          { operatorDoors, operatorFrames },
          { operatorApi },
          { ownCommits },
          { tasksChanged },
          { opening },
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
          this.#arming = this.#life.nudge({
            working: !!this.#operator,
            drive,
            arm: (at) => this.clock.arm(at),
            slice: SLICE,
          })
        }
        let chat = once(async () =>
          (await import('./chat.ts')).chatters(this.#env, 'operator')
        )
        let steps = !!this.#env.OPERATOR_STEPS_SPACES?.split(',')
          .some((space) => space.trim() == this.ctx.id?.name)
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
                  ...this.#env.SPACE_STEPS
                    ? { model: this.#env.SPACE_STEPS }
                    : {},
                },
                steps,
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
        store.lend(operatorDoors(
          this.#env,
          store,
          () => this.#work(),
          () => this.#arming,
          {
            took: (request, turn, space) => {
              let came = this.#came.get(request)
              if (came) this.#took(turn, space, came)
            },
          },
        ))
        await opening(store)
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
        // What a person is called, as the Operator asks it (@yaks/operator/operator-runtime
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
            let [space, { held }, { heldBases }, { choicesFor }] = await Promise
              .all([
                dirPart.directoryAt(this.#env).at(eid),
                import('@yaks/operator/operator-persona'),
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
        this.#life.owe(() => {
          this.#arming = this.clock.arm(Date.now())
          drive()
        })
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

  // Whether the space stands (@yaks/operator/operator-incarnation).
  #standing(): Promise<boolean | undefined> {
    return standing({
      name: this.ctx.id?.name,
      // An older alarm can arrive without the object's name.
      kept: async () => {
        let { spaceOf } = await import('@yaks/operator/operator-root')
        return spaceOf((await this.#stored()).store)
      },
      at: (eid) => dirPart.directoryAt(this.#env).at(eid),
      arm: (at) => this.clock.arm(at),
      report: (error) => caught(error, { request: 'operator admission' }),
    })
  }

  #rings = alarmTelling({
    mark: {
      get: () => this.ctx.storage.kv?.get('alarm-told') as string ?? null,
      put: (at) => this.ctx.storage.kv?.put('alarm-told', at),
    },
    tell: async (at) => {
      let eid = this.ctx.id?.name
      if (!eid && this.#store) {
        let { spaceOf } = await import('@yaks/operator/operator-root')
        eid = await spaceOf((await this.#store).store) ?? undefined
      }
      return eid
        ? await tellAlarm(childrenOf(this.#env.STORE), eid, eid, at)
        : true
    },
    now: Date.now,
  })

  #alarmChanged(at: number | null): void {
    let kv = this.ctx.storage.kv
    if (kv && (kv.get('alarm-expected') === true) != (at != null)) {
      kv.put('alarm-expected', at != null)
    }
    if (at != null) {
      this.#ctx.waitUntil?.(
        apart(() => this.#rings.arms(at)).catch((error) =>
          caught(error, { request: 'tell alarm', space: this.ctx.id?.name })
        ),
      )
    }
  }

  override async alarm(): Promise<void> {
    if (this.ceiling.stopped(true)) return await super.alarm()
    await alarmed({
      revivals: () => this.#revivals,
      stands: () => this.#standing(),
      ring: () => super.alarm(),
      clear: () => this.clock.clear(),
    })
  }

  // What this Worker lends the store's own passes
  // (@yaks/operator/operator-upkeep).
  #kept(): Upkeep {
    let env = this.#env
    let dir = () => dirPart.directoryOf(env.STORE)
    return {
      at: (eid) => dir().at(eid),
      owner: (eid) => dir().asked({ eid }),
      personAt: (email) => dir().personAt(email),
      directory: async () => (await import('./speaks.ts')).meta(env),
      give: async () =>
        (await import('./operator-channels.ts'))
          .giving(await this.#work(), env),
      objects: env.BLOBS,
      attached: async (space, sha) =>
        (await import('./attachments.ts')).attached(env, space, sha),
      bookmark: () => (this.#ctx.storage as Bookmarked).getCurrentBookmark!(),
    }
  }

  // What the package's object opens: the store, its pages' sockets, and what
  // its alarm works, which makes the Operator as it first needs it
  // (@yaks/durable-object `clock`). The alarm answers once its slice is
  // under way, held by the object (`waitUntil`): one still open when its
  // object is reset holds back every alarm after it until Cloudflare gives
  // up on it, fourteen minutes for Jeff's (T-145428). A stopped object's
  // alarm comes back when its window ends.
  protected override specify = (): Spec => ({
    open: async () => {
      let { store } = await this.#stored()
      let { upkeep } = await import('@yaks/operator/operator-upkeep')
      return {
        serve: (request) => this.fetch(request),
        // Only a page reading the Operator's store is heard on a socket.
        admit: (ws) => paged(ws.deserializeAttachment()),
        live: async () => (await this.#stored()).door,
        frame: (ws, data, take) => this.#framed(ws, data, take),
        closed: async (ws) => {
          let { tab, read, lends } = ws.deserializeAttachment() as Paged
          // The calls asked of a browser lent through it fail at once,
          // rather than waiting out their time.
          if (lends) this.#lent.gone(ws)
          if (tab && read?.person) await this.#present(read.person, ws)
        },
        works: {
          // The alarm drains owed work in this slice. A wake's extra arm is
          // for the caller that starts work outside an alarm.
          owed: () => {
            this.#life.forget()
            return null
          },
          // The runs its workers have not come for, rung for again.
          workers: () => store.fx.ring(),
          sockets: async () => (await this.#stored()).door.renew(),
          ...upkeep(store, this.#kept()),
          // The vectors its recall ranks by meaning, drained behind the
          // object's own work (@yaks/embedding `sleeper`).
          vectors: () => {
            store.vectors?.run()
            return store.vectors?.retry() ?? null
          },
          drain: async (until) => {
            let [{ drain }, operator] = await Promise.all([
              import('@yaks/operator/operator-drain'),
              this.#work(),
            ])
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
    // What each frame a page's socket sends read, by its kind.
    around: (entry, work) =>
      entry.startsWith('ws ')
        ? this.#measured('yak operator socket work', entry, work)
        : work(),
    alarm: {
      changed: (at) => this.#alarmChanged(at),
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

  // A frame from a page reading the Operator's store. A page saying where its
  // tab is (`{tab}`) says where its person is; one saying it lends their
  // browser (@yaks/extension/wire `LENDS`) is sent the Operator's browser
  // calls, and answers them. Any other is its sockets' to read.
  async #framed(
    ws: Wire,
    data: string | ArrayBuffer,
    take: () => Promise<boolean>,
  ) {
    let held = ws.deserializeAttachment() as Paged
    let offer = offered(data)
    if (offer) return await this.#lends(ws, held, offer)
    if (this.#lent.heard(ws, data)) return
    let said = tabOf(data), person = held.read?.person
    if (!said || !person) return await take()
    let { tab, warm } = said
    let starts = tabStarts(said, !!this.#operator)
    if (!warm) ws.serializeAttachment({ ...held, tab })
    if (starts.warm) {
      // Measured and timed as the object's other frames are, so a kill names
      // it: a tab's say that computed 1.4 s of CPU just before an isolate was
      // reset logged no line (bug 39d70e26).
      this.#ctx.waitUntil?.(
        this.#measured(
          'yak operator socket work',
          'warm',
          () =>
            this.timed(
              'warm',
              async () => await (await this.#work()).warm(person),
            ),
        ).catch((e) => caught(e, { request: 'operator warm' })),
      )
    }
    if (!starts.present) return
    await this.#measured(
      'yak operator socket work',
      'whereabouts',
      () => this.timed('whereabouts', () => this.#present(person)),
    )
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

let no = (status: number, message: string) =>
  Response.json({ error: 'Refused', message }, { status })

// The runtime's socket factory, declared structurally so this file needs no
// Cloudflare dependency to compile (the same declaration @yaks/durable-object
// makes for the same reason).
declare let WebSocketPair: { new (): { 0: unknown; 1: Wire } }
