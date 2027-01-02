/**
 * The `@yaks/trial/effects` facet, for a machine that runs sessions:
 *
 * - `round_run` runs a round to its cap (./running.ts), asked of sessions on
 *   this graph.
 * - `change_trial` tries a change to a text agents read against the words it
 *   replaced, on the cases that bear on it, and knocks whoever made the change
 *   with what it did and what it spent (./change.ts). It runs after the write
 *   and refuses nothing. Where no plan has room its attempts stay owed and the
 *   run waits, without spending a try. A stack turns it on with
 *   `{use: '@yaks/trial', with: {changes: true}}`.
 *
 * @module
 */
import type { Handlers } from '@yaks/effects'
import type { Host } from '@yaks/host'
import { running } from './running.ts'
import { type Asking, sessions } from './run.ts'

export { type Options, running } from './running.ts'

/** What a stack gives this plugin (`with`). */
export type Config = {
  /** try each change to a text agents read (`change_trial`) */
  changes?: boolean
}

/** The dollars at list price one change's rounds may cost together. */
export let CAP = 5

// How long a change's trial waits for a plan to have room before it looks
// again.
let WAIT = 30 * 60_000

// What answers a behavior attempt on a machine (./behavior-run.ts), found
// through the host: it composes a local stack, which no Worker can.
type Fixtures = {
  fixtureAsking: (host: never) => Asking & { close: () => Promise<void> }
}

/** The box's: a round is asked of sessions on this graph, and, where the
 * stack turns `changes` on, a changed text is tried in isolated sessions on
 * the subscriptions this host lends. */
export let effects = (host: Host, config: Config = {}): Handlers => ({
  ...running(host.graph, () => sessions(host.graph)),
  ...config.changes
    ? {
      change_trial: async (event, _tx, write, attempt) => {
        let fixtures = await host.load<Fixtures>?.(
          '@yaks/trial',
          'behavior-run',
        )
        if (!fixtures) {
          throw new Error(
            'change_trial needs a host that loads @yaks/trial/behavior-run',
          )
        }
        let { trialed } = await import('./change.ts')
        let { human } = await import('@yaks/id')
        let asking = fixtures.fixtureAsking(host as never)
        let ran = await trialed(host.graph, event.entity.eid, {
          asking,
          cap: CAP,
          signal: host.stopping,
          id: human(host.vocab),
        }).finally(() => asking.close())
        if (ran?.waits && attempt?.defer) {
          return await attempt.defer(WAIT, ran.waits)
        }
        if (ran?.tell) await write([ran.tell])
      },
    } satisfies Handlers
    : {},
})
