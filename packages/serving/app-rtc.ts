// An app's voice rooms door, `./api/rtc/`, onto the host's one Cloudflare
// Realtime account, and the close of a call whose lease lapsed. The calls to
// Realtime are @yaks/rtc/door's; this says who may knock and who pays, over a
// host that lends its directory, its stores and its spend ledger.
//
// Who may: whoever may write the app's rows (@yaks/member `edits`) and is one
// of its members, or anyone who may write it where its manifest says
// `"rtc": "open"` (@yaks/store/manifest `OPENS`), the way `"models": "open"`
// opens its models. A visitor is held per app to RTC_RATE
// (@yaks/workerd/rate).
//
// What it costs: Realtime charges $0.05 a GB leaving Cloudflare, after the
// account's free 1,000 GB a month, and nothing going in. A session is weighed
// by what it receives: each remote audio track at the 32 kbit/s Opus @yaks/rtc
// publishes, about 48 kbit/s on the wire, and each DataChannel at a flat 16
// kbit/s. The owner pays from the space's budget shared with models
// (@yaks/billing/meter `realtime`).
import { type Ledger, reserved } from '@yaks/billing/model-spend'
import { refusedSpend } from '@yaks/billing/standing'
import type { Door } from '@yaks/durable-object/door'
import type { Clock } from '@yaks/fp'
import { type Bundle, mint } from '@yaks/graph'
import { edits, mode, writes } from '@yaks/member'
import { ModelError } from '@yaks/model'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import type { Line } from '@yaks/query'
import {
  answer,
  close,
  type Rates,
  type Realtime,
  type Store,
} from '@yaks/rtc/door'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { defect, failing, outside } from '@yaks/workerd/defects'
import { type Limiter, source, visitorKey, within } from '@yaks/workerd/rate'
import type { Answer } from './api-answers.ts'

/** The Realtime account a deployment holds: one SFU app and its secret, and
 * one TURN key and its token. */
export type RealtimeEnv = {
  REALTIME_APP?: string
  REALTIME_TOKEN?: string
  TURN_KEY?: string
  TURN_TOKEN?: string
  /** Realtime's address, for a test */
  REALTIME_API?: string
  CLOCK?: Clock
}

/** The deployment an app's voice rooms door answers in. */
export type RtcEnv = RealtimeEnv & Host & { RTC_RATE?: Limiter }

/** What a host lends the door. */
export type RtcHost<E> = {
  /** The door to an app's store. */
  store: (env: E, space: Space, app: App) => Door
  /** The directory, read past any cache. */
  directory: (env: E) => Pick<Directory, 'space' | 'withBudget'>
  /** The ledger the space's spending is written on. */
  ledger: (env: E) => Ledger
}

/** Realtime's egress price, in dollars a byte. */
let BYTE = 0.05 / 1e9

// What a session costs a second, per remote track and channel it receives.
let RATES: Rates = {
  track: 48_000 / 8 * BYTE,
  channel: 16_000 / 8 * BYTE,
}

// The deployment's Realtime account, or null where its secrets are unset.
let realtimeOf = (env: RealtimeEnv): Realtime | null =>
  env.REALTIME_APP && env.REALTIME_TOKEN
    ? {
      app: env.REALTIME_APP,
      token: env.REALTIME_TOKEN,
      outside: outside(env.CLOCK),
      ...(env.TURN_KEY && env.TURN_TOKEN
        ? { turn: { key: env.TURN_KEY, token: env.TURN_TOKEN } }
        : {}),
      ...(env.REALTIME_API ? { api: env.REALTIME_API } : {}),
    }
    : null

/** Close at Realtime the session of a lapsed `sfu` row. */
export let closeCall = async (env: RealtimeEnv, row: Bundle): Promise<void> => {
  let realtime = realtimeOf(env)
  if (!realtime) throw new Error('waiting for Realtime credentials')
  await close(realtime, row)
}

// The app's store as the kernel reads and writes it: the `sfu` rows are the
// platform's own, written by nobody else.
let kept = (door: Door): Store => {
  let meta = metaOf(door, KERNEL)
  return {
    read: (line) => meta.query(line as Line),
    write: (bundles) => meta.apply(bundles, KERNEL),
  }
}

// Whether the app's own manifest opens its voice to visitors.
let opened = (door: Door) =>
  door.consume(
    '/vocab',
    async (r) => r.ok && (await r.json() as { rtc?: string }).rtc == 'open',
    {},
    KERNEL,
  )

/** `./api/rtc/*`: the door, for whoever may use it. */
export let rtcDoor =
  <E extends RtcEnv>(host: RtcHost<E>): Answer<E> => async (asked) => {
    let { env, req, path, space, app, who, refuse, json } = asked
    if (!path.startsWith('/rtc/')) return null
    if (!edits(mode(app.access), who.role)) return refuse()
    let realtime = realtimeOf(env)
    if (!realtime) {
      return json(503, 'voice_off', 'voice is not switched on here')
    }
    let door = host.store(env, space, app)
    let member = writes(who.role)
    if (!member) {
      if (!await opened(door)) {
        return who.person
          ? json(
            403,
            'not_a_member',
            "only this app's members may speak here — its owner can make you " +
              'an editor',
          )
          : refuse()
      }
      let key = `${app.eid} ${who.person ?? source(req)}`
      if (!await within(env.RTC_RATE, key, failing('rate limit'))) {
        return json(
          429,
          'too_many_requests',
          'that is a lot of calls in one minute — wait a moment and try again',
        )
      }
    }
    // Read past the directory's cache, so a refusal reads the spend before it.
    let dir = host.directory(env)
    let fresh = async () => dir.withBudget(await dir.space(space.slug) ?? space)
    return answer({
      req,
      path: path.slice('/rtc'.length),
      store: kept(door),
      meter: {
        refused: async () => refusedSpend(await fresh(), 'realtime', env),
        reserve: async (dollars) => {
          try {
            return await reserved(
              host.ledger(env),
              space,
              (remaining) => dollars <= remaining ? { dollars } : null,
              mint(),
              {
                what: 'realtime',
                visitor: member ? undefined : visitorKey(who, req),
                person: who.person ?? undefined,
              },
            )
          } catch (error) {
            if (error instanceof ModelError && error.code == 'limit') {
              return error.message
            }
            throw error
          }
        },
      },
      realtime,
      rates: RATES,
      label: app.eid,
      report: (e) =>
        defect(e, { request: `rtc ${path}`, space: space.slug, app: app.slug }),
    })
  }
