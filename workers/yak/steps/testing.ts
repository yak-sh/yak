// yak-steps bound to a test's platform as its binding reaches it, with its rooms
// in memory.
import type { AppAbout } from '@yaks/platform/app-letters'
import type { Env } from '../env.ts'
import { roomsOf } from '../../../packages/durable-object/host_testing.ts'
import { relayDoor } from '../relay-door.ts'
import { signedPlatform as platform } from '../testing.ts'
import worker, { Room } from './index.ts'

type Bound = Parameters<typeof worker.fetch>[1]

/** Bind yak-steps in `env`, before a store there is composed. `heard` is told
 * of each effect the kernel is asked to run, and for which store. Answers a
 * wait for its rooms: whether any had worked since the last. A promise `heard`
 * answers that rejects first is the kernel going silent as the effect runs. */
export let bindSteps = (
  env: Env,
  heard: (effect: string, store: string) => void | Promise<never> = () => {},
): () => Promise<boolean> => {
  let bound = {
    STORE: env.STORE,
    ERRORS: env.ERRORS,
    STEPS: {
      effectFor: (
        ...said: Parameters<ReturnType<typeof relayDoor>['effectFor']>
      ) => {
        let silence = heard(said[1], (said[0] as AppAbout).store)
        let ran = relayDoor(env).effectFor(...said)
        return silence ? Promise.race([ran, silence]) : ran
      },
    },
  } as unknown as Bound
  let { ROOMS, worked } = roomsOf((ctx) => new Room(ctx, bound))
  Object.assign(bound, { ROOMS })
  env.STEPS = {
    fetch: (request: Request) =>
      worker.fetch(request, bound, { waitUntil: () => {} }),
  } as unknown as Env['STEPS']
  return worked
}

/** A test's platform whose app stores leave yak-steps its work, and whose
 * `settled` waits for that too. */
export let stepped = (
  vars: Partial<Env> = {},
  heard?: (effect: string, store: string) => void,
): ReturnType<typeof platform> => {
  let p = platform(vars)
  let rooms = bindSteps(p.env, heard)
  let settled = p.settled
  p.settled = async () => {
    do await settled()
    while (await rooms())
  }
  return p
}
