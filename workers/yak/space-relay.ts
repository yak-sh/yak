// What a space's Operator owes, run by this Worker for yak-model
// (@yaks/directory/relay `Relays`): each run is given the Operator's store over
// its object's door, and an Operator of its own.
import { waits } from '@yaks/directory/maintenance'
import { readied, relaying, type Relays } from '@yaks/directory/relay'
import { claimed } from '@yaks/effects'
import { remote } from '@yaks/effects/work'
import { liveOver } from '@yaks/operator/operator-live-door'
import { operatorOver } from '@yaks/operator/operator-remote'
import { caught, within } from '@yaks/workerd/defects'
import type { Env } from './env.ts'
import { spaceOf } from '@yaks/platform/hosted-children'
import { attachmentTools, handleChannels } from './channels-host.ts'
import { memoryPlan } from './operator-store.ts'
import { operating } from './operator-lent.ts'
import { keyed, keysOn } from './platform-keys.ts'

/** The space whose Operator rang. */
export type SpaceAbout = { space: string }

let relays = (
  bare: Env,
  given: Parameters<typeof operating>[2] = {},
): Relays<SpaceAbout> => ({
  effectFor: async ({ space }, effect, event, last, claim) => {
    if (!claim) throw new Error("an Operator's run is relayed under its claim")
    let env = keysOn(bare)
    await keyed(env)
    let door = spaceOf({ BUILDER: env.BUILDER! }, space)
    let go = async (path: string, init: RequestInit = {}) => {
      let answer = await door.fetch(
        new Request(new URL(path, 'http://store'), {
          ...init,
          headers: {
            ...init.headers as Record<string, string>,
            'x-yak-kernel': '1',
            'x-space-eid': space,
          },
        }),
      )
      return new Response(await answer.text(), { status: answer.status })
    }
    let report = (error: unknown) =>
      void caught(error, { request: `effect ${effect}`, space })
    // What the run leaves going (`background`, such as a summary of a long
    // conversation) is finished before it is answered: a Worker's work behind an
    // answer is cut off after 30 s, and the run's claim is held until then.
    let going = new Set<Promise<unknown>>()
    let keep = (work: Promise<unknown>) => {
      let held: Promise<unknown> = work.catch(report)
        .finally(() => going.delete(held))
      going.add(held)
    }
    let working = async () => {
      let plan = await memoryPlan()
      let [store, live] = await Promise.all([
        operatorOver(plan, go, {
          claim,
          space,
          about: event.entity.eid,
          keep,
          report,
          chatter: async (via) =>
            (await import('./chat.ts')).chatters(env, 'operator')[via],
        }),
        liveOver(go, { keep, report }),
      ])
      let now = () => env.CLOCK?.now() ?? Date.now()
      let operator = operating(store, env, {
        latencyTrial: env.OPERATOR_LATENCY_TRIAL_SPACES?.split(',')
          .some((trial) => trial.trim() == space),
        tools: attachmentTools(env),
        ...live,
        holding: {
          me: claim.token,
          gone: async (holder) => !await claimed(store.g, holder, now()),
        },
        leased: store.ahead.leased,
        current: store.ahead.current,
        ...given,
      })
      handleChannels(operator, env)
      let run = store.fx.slots().find((s) => s.id == effect && s.run)?.run
      let counted = remote(go, { vocab: store.g.vocab })
      await store.ahead.begin(effect, event)
      try {
        return await relaying({
          handlers: run ? { [effect]: run } : {},
          tx: store.g.outside,
          write: async (rows) => await store.g.apply(rows, { trusted: true }),
          land: ({ run, token }, rows) => {
            // A write may change any of what was read ahead.
            store.ahead.current()
            return counted.land(run, token, rows)
          },
          waits,
          report,
          clock: env.CLOCK,
        }).effect(effect, event, last, claim)
      } finally {
        store.ahead.end()
        while (going.size) await Promise.all(going)
      }
    }
    return await within(env, { space }, working, undefined, { retain: keep })
  },
})

/** Every space's Operator's effects, done by this Worker. `given` stands over
 * what each Operator is made with. */
export let spaceRelay = (
  ...said: Parameters<typeof relays>
): Relays<SpaceAbout> => readied(waits, relays(...said))
