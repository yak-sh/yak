// yaks.app's own provider keys (ElevenLabs, Deepgram and the rest): the
// connections its own space (`yak`) holds, which its `platform` app uses, each
// under the name the Worker reads it by (`ELEVENLABS_API_KEY`), as any app's
// code reads env.NAME. A held key is imported by the platform admin. A key
// nobody holds can be given on the space's connections page.
//
// `keyed` is the Worker's env with those keys over any Worker secret of the
// same name, which answers only until its connection is given. An isolate
// reads them again once a minute (`FRESH`), so a key given or replaced
// reaches every isolate within about that.
import { PLATFORM_STORE } from '@yaks/platform/names'
import { overlaid } from '@yaks/host/config'
import { turns } from '@yaks/fp'
import { line } from '@yaks/query'
import { caught } from '@yaks/workerd/defects'
import { inFlight } from '@yaks/workerd/shared'
import type { Ctx } from './mod.ts'

let FRESH = 60_000

type Held = {
  /** the env the isolate was handed */
  base: Record<string, unknown>
  /** the keys read, by name */
  keys: Record<string, string>
  /** the one object handed out for it while the isolate lives, reading the
   * keys over the env, so what holds it (an Operator) sees every refresh */
  env: Record<string, unknown>
  /** when the keys were last read */
  at: number
  /** how many reads have ended, failed ones too */
  reads: number
  turn: ReturnType<typeof turns>
}

/** yaks.app's own keys over a host's environment. */
export type PlatformKeys = {
  /** `env` with the platform's own keys over its secrets of the same names.
   * The first ask in an isolate waits for them; one after they are a minute old
   * reads them again behind it, so no request waits on a refresh. A read that
   * fails is reported. A failed snapshot keeps the last one, or where there is
   * none yet the next ask reads again, and a credential that can't be opened
   * leaves the other bindings available. */
  keyed: <E extends object>(env: E) => Promise<E>
  /** `env`'s overlay as last read, without reading: the object `keyed`
   * refreshes, for what holds an env from before its first request. */
  keysOn: <E extends object>(env: E) => E
  /** The host's own setting before any platform connection overlays it. */
  workerKey: (env: object, name: string) => string | undefined
  /** Every string the host was started with, by name: its secrets, and its
   * settings beside them, so a secret added later is never left out. */
  workerKeys: (env: object) => Record<string, string>
  /** The keys the `platform` app's connections hold, by binding name. */
  platformKeys: (env: object) => Promise<Record<string, string>>
}

/** The platform's keys, read from the connections `ctxOf` reaches from an
 * env, or none where it reaches none. */
export let platformKeysOf = (
  ctxOf: (env: object) => Promise<Ctx | null>,
): PlatformKeys => {
  // By the env the isolate was handed, and by its overlay, so keying an
  // overlay again is keying its env.
  let held = new WeakMap<object, Held>()

  let keyed = async <E extends object>(env: E): Promise<E> => {
    let h = overlay(env)
    let now = Date.now()
    if (now - h.at < FRESH) return h.env as E
    let first = h.at == -Infinity
    if (!first) h.at = now
    let seen = h.reads
    let read = inFlight(held, h, async () => {
      // Overlapping cold requests share one read, failed or not. Each waits in
      // its own request context so a cancelled request cannot swallow its wake.
      let { ready, end, gone } = h.turn()
      try {
        await ready
        if (first && h.reads != seen) return
        let keys = await platformKeys(h.base)
        if (!gone()) {
          h.keys = keys
          h.at = Math.max(h.at, now)
        }
      } catch (e) {
        caught(e, { request: 'platform keys' })
      } finally {
        if (!gone()) h.reads++
        end()
      }
    })
    if (first) await read
    return h.env as E
  }

  let keysOn = <E extends object>(env: E): E => overlay(env).env as E

  let workerKey = (env: object, name: string): string | undefined => {
    let value = overlay(env).base[name]
    return typeof value == 'string' ? value : undefined
  }

  let workerKeys = (env: object): Record<string, string> =>
    Object.fromEntries(
      Object.entries(overlay(env).base).filter((e): e is [string, string] =>
        typeof e[1] == 'string'
      ),
    )

  let overlay = (env: object): Held => {
    let h = held.get(env)
    if (h) return h
    let base = env as Record<string, unknown>
    let made: Held = {
      base,
      keys: {},
      env: base,
      at: -Infinity,
      reads: 0,
      turn: turns(),
    }
    made.env = overlaid(base, () => made.keys)
    held.set(env, made)
    held.set(made.env, made)
    return made
  }

  let platformKeys = async (env: object): Promise<Record<string, string>> => {
    let c = await ctxOf(env)
    if (!c) return {}
    let [app] = await c.graph.read(line`.app.store=${PLATFORM_STORE}`)
    if (!app) return {}
    let { keysOf } = await import('./mod.ts')
    return keysOf(
      c,
      app.entity.eid,
      (binding, error) => caught(error, { request: 'platform keys', binding }),
    )
  }

  return { keyed, keysOn, workerKey, workerKeys, platformKeys }
}
