// The yaks.app Wire Durable Object. It lends storage to the MCP stream log
// and keeps the person's connector activity, refusal streaks and last app.
import {
  type Asked as Listed,
  type Heard,
  type Log,
  log,
} from '@yaks/mcp/stream'
import { locks } from '@yaks/fp'
import { following, type Target } from '@yaks/feedback/session'
import { watched } from '@yaks/api/reached'
import { caught } from '@yaks/workerd/defects'
import { Durable, type Spec, type State } from '@yaks/durable-object/object'
import {
  type Activity,
  ACTIVITY_LINE,
  ACTIVITY_WS,
} from './connected-activity.ts'
import { newsIn } from './connector-news.ts'
import { connectedOutbox } from './connected-outbox.ts'
import type { Delivery, DeliveryResult } from './connected-work.ts'
import { type ActivityWire, activityWire } from './connected-activity-wire.ts'
import { type Attempt, refusalWire } from './refusal-loop.ts'
import { VERSION } from '@yaks/workerd/worker-version'

type Meta = { id?: string; timestamp?: string }
type Deliver = (
  person: string,
  delivery: Delivery,
  signal: AbortSignal,
) => Promise<DeliveryResult>

/** The roster a call asks for, and the activity row it starts. */
export type Asked = Listed & { activity?: Activity }

// How many sessions' last app the object keeps.
let KEPT = 64

/** The Durable Object behind a person's connector stream and activity pages. */
export class Wire extends Durable {
  declare ctx: State
  // The release a resumed stream compares (T-33013): Cloudflare's per-deploy
  // version id, minted fresh on every deploy. The binding is absent under
  // `wrangler dev` and the probes, which fall back to the human VERSION.
  mark: string
  #log?: Log
  #activity?: ActivityWire
  #refusals?: ReturnType<typeof refusalWire>
  #lock = locks()
  #outbox?: ReturnType<typeof connectedOutbox>
  #deliver?: Deliver

  get #out() {
    let person = this.ctx.id?.name
    let send = this.#deliver
    if (!person || !send) return undefined
    return this.#outbox ??= connectedOutbox(
      this.keys,
      this.clock,
      (delivery, signal) => send(person, delivery, signal),
      () =>
        caught(
          new Error(
            'The machine did not accept durable connector activity on its first send',
          ),
          { request: 'mcp activity relay' },
        ),
    )
  }

  get log(): Log {
    return this.#log ??= log({
      keys: this.keys,
      mark: this.mark,
    })
  }

  get activity(): ActivityWire {
    return this.#activity ??= activityWire(this.keys, this.clock)
  }

  constructor(
    state: State,
    env: { CF_VERSION_METADATA?: Meta },
    deliver?: Deliver,
  ) {
    super(state)
    this.#deliver = deliver
    this.mark = env?.CF_VERSION_METADATA?.id ?? VERSION
  }

  // What the package's object opens: the door below, and nothing else. A
  // caller on a later deploy is answered on the code this incarnation has
  // (running.ts).
  protected override specify = (): Spec => ({
    open: () =>
      Promise.resolve({
        serve: (req) => this.#serve(req),
        works: {
          activity: () => this.activity.expire(),
          delivery: () => this.#out?.work(),
        },
        subs: watched({
          watch: (line, sink) => {
            if (line == ACTIVITY_LINE) return this.activity.watch(sink)
            let news = newsIn(this.log, line, sink)
            if (news) return news
            sink({ bundles: [], reset: true })
            return () => {}
          },
          tags: { request: 'wire activity' },
        }),
      }),
    report: (e, entry) => caught(e, { request: `wire ${entry}` }),
  })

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

  // A call's roster, and its activity row beside it.
  async roster({ activity, ...asked }: Asked): Promise<Heard> {
    if (activity) {
      let keeping = this.activity.start(activity).catch((error) =>
        caught(error, { request: 'wire activity start' })
      )
      if (this.ctx.waitUntil) this.ctx.waitUntil(keeping)
      else await keeping
    }
    return await this.log.roster(asked)
  }

  async #serve(req: Request): Promise<Response> {
    let url = new URL(req.url)
    let path = url.pathname
    if (path == '/roster') {
      return Response.json(await this.roster(await req.json() as Asked))
    }
    if (path == '/activity/deliver' && req.method == 'POST') {
      let out = this.#out
      if (!out) return new Response(null, { status: 503 })
      let { step, delivery } = await req.json() as {
        step: Activity
        delivery: Delivery
      }
      await this.activity.finish(step)
      await out.offer(delivery)
      return new Response(null, { status: 204 })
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
      await this.#out?.erase()
      await this.activity.erase()
      // Lines held for their agents are their words too.
      await this.keys.put('replies', [])
      await this.keys.put('talks', {})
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
    return await this.log.serve(req) ??
      new Response('not found', { status: 404 })
  }
}
