// Telling an ad network what the visit its click brought went on to do
// (T-144220): a marketing page seen, a sign-up. Sent from the server, after the
// answer, so a visitor's browser loads no ad network's code and waits on
// nothing. Only the network whose click id the arrival carries is told, and a
// visit no ad sent is told to nobody (platform-arrival.ts
// `conversionOf`).
//
// A network is data and one function: the click id it appends, and the request
// that tells it one conversion, or none where the host's settings leave it out.
// ads.ts names the networks yaks.app tells.
import type { Conversion } from './platform-arrival.ts'
import { caught, observer } from '@yaks/workerd/defects'
import type { Options } from '@yaks/outside'
import { backoff, http } from '@yaks/outside/http'

/** An ad network, reading what it needs from the host's `Settings`. */
export type Network<Settings> = {
  name: string
  /** The parameter its ad links carry its click id in. */
  click: string
  /** It keeps one of the events it is sent under the same {@link Conversion}
   * `id`, so one whose answer was lost may be sent again. */
  dedupes?: true
  /** The request that tells it this conversion, or null where the
   * settings don't set it up. */
  request: (c: Conversion, click: string, settings: Settings) => Request | null
}

/**
 * Tell each network whose click brought this visit. A network that refuses is
 * one report, never a broken page: nothing waits on it but the runtime. One that
 * fails on its own side is sent the event again only where it `dedupes`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let network = (name: string): Network<{ to: string }> => ({
 *   name,
 *   click: `${name}clid`,
 *   request: (c, click, { to }) => new Request(`${to}/${c.told}/${click}`),
 * })
 * let c = {
 *   told: 'view' as const, id: 'e1', url: 'https://yaks.app/', at: 5,
 *   ip: '', agent: 'Safari', came: { at: 5, said: { aclid: 'Ab1' } },
 * }
 * let sent: string[] = []
 * await tell({ to: 'https://ads.test' }, c, [network('a'), network('b')], (req) => {
 *   sent.push((req as Request).url)
 *   return Promise.resolve(new Response())
 * })
 * assertEquals(sent, ['https://ads.test/view/Ab1'])
 * ```
 */
export let tell = async <Settings>(
  settings: Settings,
  c: Conversion,
  networks: Network<Settings>[],
  send: typeof fetch = fetch,
  options: Options = {},
): Promise<void> => {
  await Promise.all(networks.map(async (n) => {
    let click = c.came.said[n.click]
    // Made anew for each attempt, since sending one reads its body.
    let made = () => click ? n.request(c, click, settings) : null
    if (!made()) return
    try {
      let res = await http(
        {
          service: n.name,
          name: `conversion ${c.told}`,
          replay: n.dedupes
            ? { kind: 'idempotency', key: c.id, supported: true }
            : { kind: 'never' },
          ...backoff([500, 2_000]),
        },
        (signal) => send(made()!, { signal }),
        { timeout: 8_000, observe: observer(), ...options },
      )
      if (!res.ok) {
        throw new Error(
          `${n.name} refused a ${c.told}: HTTP ${res.status}: ${
            (await res.text()).slice(0, 300)
          }`,
        )
      }
      await res.body?.cancel()
    } catch (e) {
      caught(e, { request: `conversion ${n.name}` })
    }
  }))
}
